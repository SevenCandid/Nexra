from datetime import datetime, timedelta
from io import BytesIO, StringIO
import csv
import logging
from typing import List, Optional
from fastapi import APIRouter, Depends, HTTPException, status
from fastapi.responses import StreamingResponse
from pydantic import BaseModel
from sqlalchemy.ext.asyncio import AsyncSession
from sqlalchemy import select, delete, func
from app.db.models import User, Contact, Campaign, SMSMessage, MessageStatus, CampaignStatus, ContactGroup, contact_group_association
from app.db.database import get_db
from app.api import deps
from app.schemas.schemas import CampaignCreate, CampaignResponse, CampaignListResponse, MessageStats
from app.core.queue import enqueue_sms, enqueue_batch
from app.services.gateway_manager import gateway_manager
from app.services.campaign_activity import get_campaign_activity

router = APIRouter()
logger = logging.getLogger(__name__)

@router.get("/activity")
async def campaign_activity(
    limit: int = 20,
    skip: int = 0,
    db: AsyncSession = Depends(get_db),
    current_user: User = Depends(deps.get_current_active_user),
):
    """Return campaign delivery and billing summaries for the current organization."""
    return await get_campaign_activity(db, current_user.organization_id, limit=min(limit, 100), skip=max(skip, 0))

@router.post("/{campaign_id}/duplicate", response_model=CampaignResponse)
async def duplicate_campaign(campaign_id: int, db: AsyncSession = Depends(get_db), current_user: User = Depends(deps.get_current_active_user)):
    result = await db.execute(select(Campaign).where(Campaign.id == campaign_id, Campaign.organization_id == current_user.organization_id))
    source = result.scalar_one_or_none()
    if not source:
        raise HTTPException(status_code=404, detail="Campaign not found")
    resolved_contact_ids = list(source.contact_ids or [])
    if source.group_ids:
        group_result = await db.execute(
            select(contact_group_association.c.contact_id)
            .join(ContactGroup, ContactGroup.id == contact_group_association.c.group_id)
            .where(
                ContactGroup.id.in_(source.group_ids),
                ContactGroup.organization_id == current_user.organization_id,
            )
        )
        resolved_contact_ids.extend(row[0] for row in group_result.all())
    if not resolved_contact_ids:
        message_recipients = await db.execute(
            select(SMSMessage.recipient)
            .where(
                SMSMessage.campaign_id == source.id,
                SMSMessage.organization_id == current_user.organization_id,
            )
        )
        phones = {row[0] for row in message_recipients.all() if row[0]}
        if phones:
            contact_result = await db.execute(
                select(Contact.id).where(
                    Contact.organization_id == current_user.organization_id,
                    Contact.phone_number.in_(phones),
                )
            )
            resolved_contact_ids.extend(row[0] for row in contact_result.all())
    resolved_contact_ids = list(dict.fromkeys(resolved_contact_ids))
    copy = Campaign(name=f"{source.name} (Copy)", sender=source.sender, template=source.template, status=CampaignStatus.DRAFT.value, scheduled_at=None, total_recipients=len(resolved_contact_ids), user_id=current_user.id, organization_id=current_user.organization_id, contact_ids=resolved_contact_ids, group_ids=source.group_ids, meta_data={**(source.meta_data or {}), "duplicated_from": source.id})
    db.add(copy)
    await db.flush()

    source_messages = await db.execute(
        select(SMSMessage).where(
            SMSMessage.campaign_id == source.id,
            SMSMessage.organization_id == current_user.organization_id,
        ).order_by(SMSMessage.id.asc())
    )
    recipient_rows = source_messages.scalars().all()
    unique_recipients = list(dict.fromkeys(message.recipient for message in recipient_rows if message.recipient))
    if not unique_recipients and resolved_contact_ids:
        contact_result = await db.execute(
            select(Contact.phone_number).where(
                Contact.id.in_(resolved_contact_ids),
                Contact.organization_id == current_user.organization_id,
            )
        )
        unique_recipients = list(dict.fromkeys(row[0] for row in contact_result.all() if row[0]))
    for recipient in unique_recipients:
        db.add(SMSMessage(
            sender=source.sender,
            recipient=recipient,
            content=source.template,
            status=MessageStatus.PENDING.value,
            provider_name="Arkesel",
            user_id=current_user.id,
            organization_id=current_user.organization_id,
            campaign_id=copy.id,
        ))
    copy.total_recipients = len(unique_recipients)
    await db.commit(); await db.refresh(copy)
    return copy

@router.get("", response_model=CampaignListResponse)
async def get_campaigns(
    status: Optional[str] = None,
    q: Optional[str] = None,
    limit: int = 20,
    skip: int = 0,
    db: AsyncSession = Depends(get_db),
    current_user: User = Depends(deps.get_current_active_user)
):
    """
    List campaigns for the organization with search and filtering.
    """
    # Build query
    base_query = select(Campaign).where(Campaign.organization_id == current_user.organization_id)
    
    if q:
        base_query = base_query.where(Campaign.name.ilike(f"%{q}%"))
        
    if status:
        if status == 'delivering' or status == 'pending':
            base_query = base_query.where(Campaign.status.in_(['draft', 'scheduled', 'sending', 'delivering']))
        elif status == 'delivered' or status == 'completed':
            base_query = base_query.where(Campaign.status == 'completed')
        elif status == 'failed':
            base_query = base_query.where(Campaign.status.in_(['failed', 'cancelled']))
        else:
            base_query = base_query.where(Campaign.status == status)

    # Get total count for pagination
    count_query = select(func.count()).select_from(base_query.subquery())
    count_result = await db.execute(count_query)
    total = count_result.scalar() or 0

    # Get items with ordering and pagination
    query = base_query.order_by(Campaign.id.desc()).offset(skip).limit(limit)
    result = await db.execute(query)
    campaigns = result.scalars().all()
    
    return CampaignListResponse(items=campaigns, total=total)

@router.post("", response_model=CampaignResponse)
async def create_campaign(
    campaign_in: CampaignCreate,
    db: AsyncSession = Depends(get_db),
    current_user: User = Depends(deps.get_current_active_user)
):
    """
    Create a new campaign and store contact associations for later broadcast.
    """
    from app.db.models import SenderID, SenderIDStatus, UserRole
    if current_user.role != UserRole.SUPERADMIN:
        s_query = select(SenderID).where(
            SenderID.sender_id == campaign_in.sender,
            SenderID.organization_id == current_user.organization_id,
            SenderID.status == SenderIDStatus.APPROVED
        )
        s_result = await db.execute(s_query)
        if not s_result.scalar_one_or_none():
            raise HTTPException(
                status_code=400, 
                detail=f"Sender ID '{campaign_in.sender}' is not approved. Please request approval in settings."
            )
    else:
        # SUPERADMIN: auto-save the sender ID if it doesn't exist
        s_query = select(SenderID).where(
            SenderID.sender_id == campaign_in.sender,
            SenderID.organization_id == current_user.organization_id
        )
        s_result = await db.execute(s_query)
        if not s_result.scalar_one_or_none():
            new_sender = SenderID(
                sender_id=campaign_in.sender,
                organization_id=current_user.organization_id,
                status=SenderIDStatus.APPROVED,
                purpose="Auto-saved by SuperAdmin",
                requested_by=current_user.id
            )
            db.add(new_sender)
            await db.flush()

    # 0.5 Process raw_contacts based on persistence choice
    if campaign_in.raw_contacts and campaign_in.contact_persistence in ["save_group", "save_contacts"]:
        phones = [rc.phone for rc in campaign_in.raw_contacts]
        existing_stmt = select(Contact).where(Contact.phone_number.in_(phones), Contact.organization_id == current_user.organization_id)
        existing_res = await db.execute(existing_stmt)
        existing_contacts = {c.phone_number: c for c in existing_res.scalars().all()}
        
        new_group = None
        if campaign_in.contact_persistence == "save_group":
            new_group = ContactGroup(
                name=campaign_in.group_name or f"Imported Contacts {datetime.utcnow().strftime('%Y-%m-%d')}",
                organization_id=current_user.organization_id
            )
            db.add(new_group)
            await db.flush()
            if not campaign_in.group_ids:
                campaign_in.group_ids = []
            campaign_in.group_ids.append(new_group.id)

        if not campaign_in.contact_ids:
            campaign_in.contact_ids = []

        for rc in campaign_in.raw_contacts:
            contact = existing_contacts.get(rc.phone)
            if not contact:
                # Split full name into first/last parts for proper personalization
                _name_parts = (rc.name or '').strip().split(' ', 1)
                _rc_first = _name_parts[0] if _name_parts else ''
                _rc_last = _name_parts[1] if len(_name_parts) > 1 else ''
                contact = Contact(
                    phone_number=rc.phone,
                    first_name=_rc_first,
                    last_name=_rc_last,
                    organization_id=current_user.organization_id
                )
                db.add(contact)
                await db.flush()
            if new_group:
                # Add to group if not already in it
                stmt = select(contact_group_association).where(
                    contact_group_association.c.contact_id == contact.id,
                    contact_group_association.c.group_id == new_group.id
                )
                if not (await db.execute(stmt)).first():
                    await db.execute(contact_group_association.insert().values(contact_id=contact.id, group_id=new_group.id))
            
            campaign_in.contact_ids.append(contact.id)

    # 0.6 Resolve groups to contacts if any
    all_contact_ids = set(campaign_in.contact_ids or [])
    if campaign_in.group_ids:
        # Resolve contacts from valid groups
        group_stmt = select(contact_group_association.c.contact_id).join(
            ContactGroup, ContactGroup.id == contact_group_association.c.group_id
        ).where(
            ContactGroup.id.in_(campaign_in.group_ids),
            ContactGroup.organization_id == current_user.organization_id
        )
        group_res = await db.execute(group_stmt)
        for row in group_res:
            all_contact_ids.add(row[0])
            
    unique_contact_ids = list(all_contact_ids)

    # Count total recipients including temporary
    total_recipients = len(unique_contact_ids)
    if campaign_in.raw_contacts and campaign_in.contact_persistence == "temporary":
        total_recipients += len(campaign_in.raw_contacts)

    # Create Campaign record (SCHEDULED if time provided, else DRAFT)
    status = CampaignStatus.SCHEDULED if campaign_in.scheduled_at else CampaignStatus.DRAFT
    db_obj = Campaign(
        name=campaign_in.name,
        sender=campaign_in.sender,
        template=campaign_in.template,
        scheduled_at=campaign_in.scheduled_at,
        organization_id=current_user.organization_id,
        user_id=current_user.id,
        contact_ids=unique_contact_ids, # Save the resolved unique IDs
        group_ids=campaign_in.group_ids,   # Save the original group selection
        status=status,
        total_recipients=total_recipients
    )
    db.add(db_obj)
    await db.flush() # Get the ID before creating messages
    
    # 1. Fetch Contacts to create associated messages
    stmt = select(Contact).where(
        Contact.id.in_(unique_contact_ids),
        Contact.organization_id == current_user.organization_id
    )
    result = await db.execute(stmt)
    contacts = result.scalars().all()

    class UnifiedContact:
        def __init__(self, first_name, last_name, phone_number):
            self.first_name = first_name
            self.last_name = last_name
            self.phone_number = phone_number
            
    unified_contacts = [UnifiedContact(c.first_name, c.last_name, c.phone_number) for c in contacts]
    
    if campaign_in.raw_contacts and campaign_in.contact_persistence == "temporary":
        # Save temporary recipients to DB
        from app.db.models import TemporaryRecipient
        retention_days = 1 # Configurable via env ideally
        expires_at = datetime.utcnow() + timedelta(days=retention_days)
        
        for rc in campaign_in.raw_contacts:
            # Split full name into first/last parts so {first_name}, {last_name} personalization works correctly
            _parts = (rc.name or '').strip().split(' ', 1)
            _first = _parts[0] if _parts else ''
            _last = _parts[1] if len(_parts) > 1 else ''
            temp_rec = TemporaryRecipient(
                phone_number=rc.phone,
                first_name=_first,
                expires_at=expires_at,
                campaign_id=db_obj.id,
                organization_id=current_user.organization_id
            )
            db.add(temp_rec)
            unified_contacts.append(UnifiedContact(_first, _last, rc.phone))
    
    # 2. Create individual PENDING SMSMessage records upfront
    for contact in unified_contacts:
        # Personalize message 
        f_name = (contact.first_name or "").strip()
        l_name = (contact.last_name or "").strip()
        full_name = f"{f_name} {l_name}".strip()
        
        # Fallback for {name}
        display_name = full_name if full_name else (f_name if f_name else contact.phone_number)

        content = db_obj.template
        content = content.replace("{first_name}", f_name)
        content = content.replace("{last_name}", l_name)
        content = content.replace("{name}", display_name)
        content = content.replace("{phone_number}", contact.phone_number)
        
        msg = SMSMessage(
            sender=db_obj.sender,
            recipient=contact.phone_number,
            content=content,
            status=MessageStatus.PENDING,
            user_id=current_user.id,
            organization_id=current_user.organization_id,
            campaign_id=db_obj.id,
            provider_name="Arkesel"
        )
        db.add(msg)
        
    await db.commit()
    await db.refresh(db_obj)
    return db_obj

@router.get("/{campaign_id}", response_model=CampaignResponse)
async def get_campaign(
    campaign_id: int,
    db: AsyncSession = Depends(get_db),
    current_user: User = Depends(deps.get_current_active_user)
):
    """
    Get a specific campaign by ID.
    """
    stmt = select(Campaign).where(Campaign.id == campaign_id, Campaign.organization_id == current_user.organization_id)
    result = await db.execute(stmt)
    campaign = result.scalar_one_or_none()
    
    if not campaign:
        raise HTTPException(status_code=404, detail="Campaign not found")
        
    return campaign

@router.put("/{campaign_id}", response_model=CampaignResponse)
async def update_campaign(
    campaign_id: int,
    campaign_in: CampaignCreate,
    db: AsyncSession = Depends(get_db),
    current_user: User = Depends(deps.get_current_active_user)
):
    """
    Update an existing campaign. Only possible if not yet completed.
    """
    stmt = select(Campaign).where(Campaign.id == campaign_id, Campaign.organization_id == current_user.organization_id)
    result = await db.execute(stmt)
    campaign = result.scalar_one_or_none()
    
    if not campaign:
        raise HTTPException(status_code=404, detail="Campaign not found")
    
    if campaign.status == "completed":
        raise HTTPException(status_code=400, detail="Cannot edit a completed campaign")

    campaign.name = campaign_in.name
    campaign.template = campaign_in.template
    campaign.scheduled_at = campaign_in.scheduled_at
    
    # Auto-set status if scheduled
    if campaign.scheduled_at and campaign.status in [CampaignStatus.DRAFT.value, CampaignStatus.SCHEDULED.value]:
        campaign.status = CampaignStatus.SCHEDULED.value
    elif not campaign.scheduled_at and campaign.status == CampaignStatus.SCHEDULED.value:
        campaign.status = CampaignStatus.DRAFT.value

    await db.commit()
    await db.refresh(campaign)
    return campaign

@router.post("/{campaign_id}/broadcast")
async def broadcast_campaign(
    campaign_id: int,
    use_payg: bool = True,
    db: AsyncSession = Depends(get_db),
    current_user: User = Depends(deps.get_current_active_user)
):
    """
    Manually trigger the broadcast for a draft/scheduled campaign.
    Checks for gateway availability before starting.
    """
    # 1. Fetch Campaign
    stmt = select(Campaign).where(Campaign.id == campaign_id, Campaign.organization_id == current_user.organization_id)
    result = await db.execute(stmt)
    campaign = result.scalar_one_or_none()
    
    if not campaign:
        raise HTTPException(status_code=404, detail="Campaign not found")
    
    if campaign.status in [CampaignStatus.SENDING, CampaignStatus.COMPLETED]:
        raise HTTPException(status_code=400, detail=f"Campaign is already {campaign.status}")

    # A duplicated campaign from an older release may have contact metadata but
    # no SMSMessage rows. Rebuild those rows before the worker is started.
    message_count_result = await db.execute(
        select(func.count(SMSMessage.id)).where(SMSMessage.campaign_id == campaign_id)
    )
    message_count = int(message_count_result.scalar() or 0)
    if message_count == 0:
        recipient_numbers = []
        contact_ids = list(campaign.contact_ids or [])
        source_id = (campaign.meta_data or {}).get("duplicated_from")

        if source_id:
            source_messages = await db.execute(
                select(SMSMessage.recipient).where(
                    SMSMessage.campaign_id == source_id,
                    SMSMessage.organization_id == current_user.organization_id,
                )
            )
            recipient_numbers.extend(row[0] for row in source_messages.all() if row[0])

        if contact_ids:
            contacts = await db.execute(
                select(Contact.phone_number).where(
                    Contact.id.in_(contact_ids),
                    Contact.organization_id == current_user.organization_id,
                )
            )
            recipient_numbers.extend(row[0] for row in contacts.all() if row[0])

        recipient_numbers = list(dict.fromkeys(recipient_numbers))
        if not recipient_numbers:
            raise HTTPException(
                status_code=status.HTTP_400_BAD_REQUEST,
                detail="This campaign has no recipients. Select at least one contact before sending.",
            )

        for recipient in recipient_numbers:
            db.add(SMSMessage(
                sender=campaign.sender,
                recipient=recipient,
                content=campaign.template,
                status=MessageStatus.PENDING.value,
                provider_name="Arkesel",
                user_id=current_user.id,
                organization_id=current_user.organization_id,
                campaign_id=campaign.id,
            ))
        campaign.total_recipients = len(recipient_numbers)
        await db.flush()

    # 2. Check Gateway Availability (Pre-flight)
    # For now, we check the default route for a sample or just general readiness
    ready = gateway_manager.is_provider_ready("Arkesel")
    if not ready:
        # 1. Mark Campaign as FAILED
        campaign.status = CampaignStatus.FAILED
        
        # 2. Mark all PENDING messages for this campaign as FAILED
        msg_stmt = (
            select(SMSMessage)
            .where(SMSMessage.campaign_id == campaign_id, SMSMessage.status == MessageStatus.PENDING)
        )
        msg_result = await db.execute(msg_stmt)
        pending_messages = msg_result.scalars().all()
        for msg in pending_messages:
            msg.status = MessageStatus.FAILED
            
        await db.commit()
        raise HTTPException(
            status_code=status.HTTP_503_SERVICE_UNAVAILABLE,
            detail="Primary SMS Gateway is offline. All messages marked as failed. Please check connections before retrying."
        )

    # 3. Determine if immediate or scheduled
    now = datetime.utcnow()
    is_immediate = True
    if campaign.scheduled_at and campaign.scheduled_at > now + timedelta(minutes=1):
        is_immediate = False
        campaign.status = CampaignStatus.SCHEDULED
        logger.info(f"Campaign {campaign.id} scheduled for {campaign.scheduled_at}")
    else:
        campaign.status = CampaignStatus.SENDING
        logger.info(f"Campaign {campaign.id} starting immediate broadcast")

    # Update meta_data with use_payg preference
    meta = dict(campaign.meta_data or {})
    meta["use_payg"] = use_payg
    campaign.meta_data = meta

    await db.commit()
    
    # 4. Trigger Worker if immediate
    if is_immediate:
        # Enqueue the batch process
        from app.core.queue import enqueue_batch
        await enqueue_batch(campaign.id)
    
    return {
        "message": "Broadcast scheduled successfully" if not is_immediate else "Broadcast started successfully",
        "status": campaign.status
    }

@router.post("/{campaign_id}/retry")
async def retry_campaign(
    campaign_id: int,
    db: AsyncSession = Depends(get_db),
    current_user: User = Depends(deps.get_current_active_user)
):
    """
    Retry all failed messages in a campaign.
    """
    # 1. Verify campaign ownership
    stmt = select(Campaign).where(Campaign.id == campaign_id, Campaign.organization_id == current_user.organization_id)
    result = await db.execute(stmt)
    campaign = result.scalar_one_or_none()
    
    if not campaign:
        raise HTTPException(status_code=404, detail="Campaign not found")

    # 2. Find all failed messages for this campaign
    msg_stmt = select(SMSMessage).where(
        SMSMessage.campaign_id == campaign_id,
        SMSMessage.status.in_([MessageStatus.FAILED.value, MessageStatus.NOT_DELIVERED.value])
    )
    msg_result = await db.execute(msg_stmt)
    failed_messages = msg_result.scalars().all()
    
    if not failed_messages:
        return {"message": "No failed messages found for this campaign."}

    # 3. Reset and re-enqueue
    for msg in failed_messages:
        msg.status = MessageStatus.PENDING
        msg.retry_count = 0
        await db.commit() # Commit each to be safe for background task
        await enqueue_sms(msg.id)

    return {"message": f"Successfully re-enqueued {len(failed_messages)} messages for retry."}

@router.delete("/{campaign_id}")
async def delete_campaign(
    campaign_id: int,
    db: AsyncSession = Depends(get_db),
    current_user: User = Depends(deps.get_current_active_user)
):
    """
    Delete a campaign and all its associated messages.
    """
    stmt = select(Campaign).where(
        Campaign.id == campaign_id,
        Campaign.organization_id == current_user.organization_id
    )
    result = await db.execute(stmt)
    campaign = result.scalar_one_or_none()
    
    if not campaign:
        raise HTTPException(status_code=404, detail="Campaign not found")

    # Delete associated messages explicitly
    msg_delete_stmt = delete(SMSMessage).where(SMSMessage.campaign_id == campaign_id)
    await db.execute(msg_delete_stmt)
    
    await db.delete(campaign)
    await db.commit()
    return {"message": "Campaign and associated messages deleted successfully"}
@router.get("/{campaign_id}/stats", response_model=MessageStats)
async def get_campaign_stats(
    campaign_id: int,
    db: AsyncSession = Depends(get_db),
    current_user: User = Depends(deps.get_current_active_user)
):
    """
    Get message statistics for a specific campaign.
    """
    # Verify campaign belongs to org
    c_stmt = select(Campaign).where(
        Campaign.id == campaign_id,
        Campaign.organization_id == current_user.organization_id
    )
    c_res = await db.execute(c_stmt)
    if not c_res.scalar_one_or_none():
        raise HTTPException(status_code=404, detail="Campaign not found")

    async def get_count(status: Optional[str] = None):
        query = select(func.count(SMSMessage.id)).where(
            SMSMessage.campaign_id == campaign_id,
            SMSMessage.organization_id == current_user.organization_id
        )
        if status:
            query = query.where(SMSMessage.status == status)
        result = await db.execute(query)
        return result.scalar() or 0

    return MessageStats(
        total=await get_count(),
        submitted=await get_count(MessageStatus.SUBMITTED),
        delivered=await get_count(MessageStatus.DELIVERED),
        pending=(await get_count(MessageStatus.PENDING)) + (await get_count(MessageStatus.PROCESSING)),
        failed=(
            await get_count(MessageStatus.FAILED)
            + await get_count(MessageStatus.NOT_DELIVERED)
        )
    )

@router.get("/{campaign_id}/recipients")
async def get_campaign_recipients(
    campaign_id: int,
    skip: int = 0,
    limit: int = 50,
    status: Optional[str] = None,
    db: AsyncSession = Depends(get_db),
    current_user: User = Depends(deps.get_current_active_user)
):
    """
    Return a paginated list of all SMS recipients for a campaign,
    including message_id, phone number, name, delivery status, and error info.
    """
    c_stmt = select(Campaign).where(
        Campaign.id == campaign_id,
        Campaign.organization_id == current_user.organization_id
    )
    c_res = await db.execute(c_stmt)
    campaign = c_res.scalar_one_or_none()
    if not campaign:
        raise HTTPException(status_code=404, detail="Campaign not found")

    # Repair legacy duplicated campaigns that have a recipient count/contact
    # metadata but were created before duplicate SMS rows were persisted.
    existing_count = await db.scalar(
        select(func.count(SMSMessage.id)).where(
            SMSMessage.campaign_id == campaign_id,
            SMSMessage.organization_id == current_user.organization_id,
        )
    )
    if not existing_count:
        recipient_numbers = []
        source_id = (campaign.meta_data or {}).get("duplicated_from")
        if source_id:
            source_rows = await db.execute(
                select(SMSMessage.recipient).where(
                    SMSMessage.campaign_id == source_id,
                    SMSMessage.organization_id == current_user.organization_id,
                )
            )
            recipient_numbers.extend(row[0] for row in source_rows.all() if row[0])
        if campaign.contact_ids:
            contact_rows = await db.execute(
                select(Contact.phone_number).where(
                    Contact.id.in_(campaign.contact_ids),
                    Contact.organization_id == current_user.organization_id,
                )
            )
            recipient_numbers.extend(row[0] for row in contact_rows.all() if row[0])
        recipient_numbers = list(dict.fromkeys(recipient_numbers))
        for recipient in recipient_numbers:
            db.add(SMSMessage(
                sender=campaign.sender,
                recipient=recipient,
                content=campaign.template,
                status=MessageStatus.PENDING.value,
                provider_name="Arkesel",
                user_id=current_user.id,
                organization_id=current_user.organization_id,
                campaign_id=campaign.id,
            ))
        if recipient_numbers:
            campaign.total_recipients = len(recipient_numbers)
            await db.commit()

    count_stmt = select(func.count(SMSMessage.id)).where(
        SMSMessage.campaign_id == campaign_id,
        SMSMessage.organization_id == current_user.organization_id
    )
    status_values = [value.strip().lower() for value in (status or '').split(',') if value.strip()]
    if status_values:
        count_stmt = count_stmt.where(SMSMessage.status.in_(status_values))
    count_res = await db.execute(count_stmt)
    total = count_res.scalar() or 0

    msg_stmt = (
        select(SMSMessage)
        .where(
            SMSMessage.campaign_id == campaign_id,
            SMSMessage.organization_id == current_user.organization_id,
        )
        .order_by(SMSMessage.id.asc())
        .offset(skip)
        .limit(limit)
    )
    if status_values:
        msg_stmt = msg_stmt.where(SMSMessage.status.in_(status_values))
    msg_res = await db.execute(msg_stmt)
    messages = msg_res.scalars().all()

    # Build phone -> contact name map
    contact_ids = campaign.contact_ids or []
    name_map = {}
    if contact_ids:
        contacts_stmt = select(Contact).where(
            Contact.id.in_(contact_ids),
            Contact.organization_id == current_user.organization_id
        )
        contacts_res = await db.execute(contacts_stmt)
        for c in contacts_res.scalars().all():
            full = f"{c.first_name or ''} {c.last_name or ''}".strip()
            name_map[c.phone_number] = full or None

    items = [
        {
            "id": msg.id,
            "phone": msg.recipient,
            "name": name_map.get(msg.recipient),
            "status": msg.status,
            "error_message": msg.error_message,
            "retry_count": msg.retry_count,
            "sent_at": msg.sent_at.isoformat() if msg.sent_at else None,
            "delivered_at": msg.delivered_at.isoformat() if msg.delivered_at else None,
        }
        for msg in messages
    ]

    return {"items": items, "total": total}


@router.get("/{campaign_id}/recipients/export")
async def export_campaign_recipients(
    campaign_id: int,
    export_format: str = "xlsx",
    status_filter: Optional[str] = None,
    db: AsyncSession = Depends(get_db),
    current_user: User = Depends(deps.get_current_active_user),
):
    """Export a campaign's recipients as a styled Excel workbook or PDF report."""
    campaign_res = await db.execute(select(Campaign).where(
        Campaign.id == campaign_id,
        Campaign.organization_id == current_user.organization_id,
    ))
    campaign = campaign_res.scalar_one_or_none()
    if not campaign:
        raise HTTPException(status_code=404, detail="Campaign not found")

    status_values = [value.strip().lower() for value in (status_filter or '').split(',') if value.strip()]
    query = select(SMSMessage).where(
        SMSMessage.campaign_id == campaign_id,
        SMSMessage.organization_id == current_user.organization_id,
    ).order_by(SMSMessage.id.asc())
    if status_values:
        query = query.where(SMSMessage.status.in_(status_values))
    messages = (await db.execute(query)).scalars().all()

    contact_ids = campaign.contact_ids or []
    name_map = {}
    if contact_ids:
        contacts_res = await db.execute(select(Contact).where(
            Contact.id.in_(contact_ids),
            Contact.organization_id == current_user.organization_id,
        ))
        for contact in contacts_res.scalars().all():
            name_map[contact.phone_number] = f"{contact.first_name or ''} {contact.last_name or ''}".strip() or ""

    status_labels = {
        "pending": "Pending", "processing": "Pending", "submitted": "Submitted / Delivering",
        "delivered": "Delivered", "failed": "Failed", "not_delivered": "Not Delivered",
    }
    rows = []
    headers = ["#", "Contact", "Phone Number", "Status", "Sent At", "Delivered At", "Error"]
    for index, message in enumerate(messages, start=1):
        rows.append([
            index,
            name_map.get(message.recipient, ""),
            message.recipient,
            status_labels.get(str(message.status), str(message.status).title()),
            message.sent_at.strftime("%Y-%m-%d %H:%M:%S UTC") if message.sent_at else "",
            message.delivered_at.strftime("%Y-%m-%d %H:%M:%S UTC") if message.delivered_at else "",
            message.error_message or "",
        ])

    normalized_format = export_format.lower().strip()
    safe_name = "".join(char if char.isalnum() or char in "-_" else "-" for char in campaign.name).strip("-") or "campaign"
    suffix = status_filter.replace(',', '-') if status_filter else "all"

    if normalized_format == "csv":
        output = StringIO()
        writer = csv.writer(output, lineterminator="\n")
        writer.writerow(headers)
        writer.writerows(rows)
        csv_bytes = BytesIO(output.getvalue().encode("utf-8-sig"))
        return StreamingResponse(
            csv_bytes,
            media_type="text/csv; charset=utf-8",
            headers={"Content-Disposition": f'attachment; filename="{safe_name}-{suffix}.csv"'}
        )

    if normalized_format in {"xlsx", "excel"}:
        from openpyxl import Workbook
        from openpyxl.styles import Alignment, Font, PatternFill
        from openpyxl.utils import get_column_letter

        workbook = Workbook()
        sheet = workbook.active
        sheet.title = "Recipients"
        sheet.merge_cells("A1:G1")
        sheet["A1"] = f"COFORME Recipient Report - {campaign.name}"
        sheet["A1"].font = Font(size=16, bold=True, color="FFFFFF")
        sheet["A1"].fill = PatternFill("solid", fgColor="1D4ED8")
        sheet["A1"].alignment = Alignment(horizontal="center")
        sheet.merge_cells("A2:G2")
        sheet["A2"] = f"Status: {suffix.replace('-', ', ')} | Generated: {datetime.utcnow():%Y-%m-%d %H:%M:%S UTC} | Recipients: {len(rows)}"
        sheet["A2"].font = Font(italic=True, color="64748B")
        for column, header in enumerate(headers, start=1):
            cell = sheet.cell(row=4, column=column, value=header)
            cell.font = Font(bold=True, color="FFFFFF")
            cell.fill = PatternFill("solid", fgColor="2563EB")
            cell.alignment = Alignment(horizontal="center")
        for row_index, row in enumerate(rows, start=5):
            for column, value in enumerate(row, start=1):
                sheet.cell(row=row_index, column=column, value=value)
        widths = [7, 24, 20, 20, 23, 23, 42]
        for column, width in enumerate(widths, start=1):
            sheet.column_dimensions[get_column_letter(column)].width = width
        sheet.freeze_panes = "A5"
        sheet.auto_filter.ref = f"A4:G{max(4, len(rows) + 4)}"
        output = BytesIO()
        workbook.save(output)
        output.seek(0)
        return StreamingResponse(output, media_type="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet", headers={"Content-Disposition": f'attachment; filename="{safe_name}-{suffix}.xlsx"'})

    if normalized_format == "pdf":
        from reportlab.lib import colors
        from reportlab.lib.enums import TA_CENTER
        from reportlab.lib.pagesizes import A4, landscape
        from reportlab.lib.styles import getSampleStyleSheet, ParagraphStyle
        from reportlab.lib.units import mm
        from reportlab.platypus import Paragraph, SimpleDocTemplate, Spacer, Table, TableStyle

        output = BytesIO()
        document = SimpleDocTemplate(output, pagesize=landscape(A4), rightMargin=10 * mm, leftMargin=10 * mm, topMargin=10 * mm, bottomMargin=10 * mm)
        styles = getSampleStyleSheet()
        title_style = ParagraphStyle("ReportTitle", parent=styles["Title"], fontSize=17, textColor=colors.HexColor("#1D4ED8"), alignment=TA_CENTER, spaceAfter=5)
        meta_style = ParagraphStyle("ReportMeta", parent=styles["Normal"], fontSize=8, textColor=colors.HexColor("#64748B"), alignment=TA_CENTER, spaceAfter=10)
        cell_style = ParagraphStyle("Cell", parent=styles["Normal"], fontSize=7, leading=9)
        story = [Paragraph(f"COFORME Recipient Report - {campaign.name}", title_style), Paragraph(f"Status: {suffix.replace('-', ', ')} | Generated: {datetime.utcnow():%Y-%m-%d %H:%M:%S UTC} | Recipients: {len(rows)}", meta_style)]
        table_data = [[Paragraph(f"<b>{header}</b>", cell_style) for header in ["#", "Contact", "Phone Number", "Status", "Sent At", "Delivered At", "Error"]]]
        table_data.extend([[Paragraph(str(value).replace("&", "&amp;").replace("<", "&lt;"), cell_style) for value in row] for row in rows])
        table = Table(table_data, repeatRows=1, colWidths=[10 * mm, 38 * mm, 34 * mm, 32 * mm, 40 * mm, 40 * mm, 70 * mm])
        table.setStyle(TableStyle([
            ("BACKGROUND", (0, 0), (-1, 0), colors.HexColor("#2563EB")),
            ("TEXTCOLOR", (0, 0), (-1, 0), colors.white),
            ("GRID", (0, 0), (-1, -1), 0.25, colors.HexColor("#CBD5E1")),
            ("ROWBACKGROUNDS", (0, 1), (-1, -1), [colors.white, colors.HexColor("#F8FAFC")]),
            ("VALIGN", (0, 0), (-1, -1), "TOP"),
            ("LEFTPADDING", (0, 0), (-1, -1), 4), ("RIGHTPADDING", (0, 0), (-1, -1), 4),
            ("TOPPADDING", (0, 0), (-1, -1), 4), ("BOTTOMPADDING", (0, 0), (-1, -1), 4),
        ]))
        story.append(table)
        document.build(story)
        output.seek(0)
        return StreamingResponse(output, media_type="application/pdf", headers={"Content-Disposition": f'attachment; filename="{safe_name}-{suffix}.pdf"'})

    raise HTTPException(status_code=400, detail="Export format must be csv, xlsx, or pdf")


@router.post("/{campaign_id}/messages/{message_id}/retry")
async def retry_single_message(
    campaign_id: int,
    message_id: int,
    db: AsyncSession = Depends(get_db),
    current_user: User = Depends(deps.get_current_active_user)
):
    """Retry a single failed message by its ID."""
    stmt = select(SMSMessage).where(
        SMSMessage.id == message_id,
        SMSMessage.campaign_id == campaign_id,
        SMSMessage.organization_id == current_user.organization_id
    )
    res = await db.execute(stmt)
    msg = res.scalar_one_or_none()
    if not msg:
        raise HTTPException(status_code=404, detail="Message not found")
    if msg.status not in (MessageStatus.FAILED.value, MessageStatus.NOT_DELIVERED.value):
        raise HTTPException(status_code=400, detail=f"Message is not in a failed state (current: {msg.status})")

    msg.status = MessageStatus.PENDING
    msg.retry_count = (msg.retry_count or 0) + 1
    msg.error_message = None
    await db.commit()
    await enqueue_sms(msg.id)
    return {"message": "Message re-enqueued for delivery."}


class RetrySelectedRequest(BaseModel):
    message_ids: List[int]

@router.post("/{campaign_id}/messages/retry-selected")
async def retry_selected_messages(
    campaign_id: int,
    body: RetrySelectedRequest,
    db: AsyncSession = Depends(get_db),
    current_user: User = Depends(deps.get_current_active_user)
):
    """Retry a specific selection of failed message IDs from a campaign."""
    if not body.message_ids:
        raise HTTPException(status_code=400, detail="No message IDs provided.")

    stmt = select(SMSMessage).where(
        SMSMessage.id.in_(body.message_ids),
        SMSMessage.campaign_id == campaign_id,
        SMSMessage.organization_id == current_user.organization_id,
        SMSMessage.status.in_([MessageStatus.FAILED.value, MessageStatus.NOT_DELIVERED.value])
    )
    res = await db.execute(stmt)
    messages = res.scalars().all()

    if not messages:
        return {"message": "No failed messages found for the given IDs."}

    count = 0
    for msg in messages:
        msg.status = MessageStatus.PENDING
        msg.retry_count = (msg.retry_count or 0) + 1
        msg.error_message = None
        count += 1

    await db.commit()
    for msg in messages:
        await enqueue_sms(msg.id)

    return {"message": f"Successfully re-enqueued {count} messages for retry."}
