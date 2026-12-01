# Feature Specification: Wardrobe Manager

**Feature Branch**: `001-wardrobe-manager`

**Created**: 2026-10-31

**Status**: Draft

**Input**: User description: "I want to create an application with the following features: 1. i upload a media of my tshirt/pant/socks/shoes/vests/caps/sunglasses, and an application shows it as a carousel. 2. I can check which clothes I have already worn, so i dont have to scavenge my wardrobe at 6 am, looking for what to wear. 3. the laundry concept piles up a gauge bar, indicating that its time to do my laundry, so i dont end up with nothing to wear. 4. I create a tier list of what i have right now, so i can donate the clothes i dont need, and look for which piece of clothing i need to buy."

## User Scenarios & Testing *(mandatory)*

### User Story 1 - Digitize wardrobe and browse as a carousel (Priority: P1)

The user photographs or uploads images of each clothing item (t-shirts, pants, socks, shoes, vests, caps, sunglasses), assigns a category, and browses the collection as a swipeable carousel, so they can pick an outfit visually in seconds instead of digging through the physical wardrobe.

**Why this priority**: Every other feature depends on items existing in the app. A browsable visual wardrobe alone is a usable MVP.

**Independent Test**: Upload several items across different categories, then browse them in the carousel, filtering by category. Delivers value as a visual catalogue of the wardrobe.

**Acceptance Scenarios**:

1. **Given** an empty wardrobe, **When** the user uploads an image and selects the category "Shoes", **Then** the item appears in the carousel under Shoes.
2. **Given** a wardrobe with items in several categories, **When** the user selects a category, **Then** the carousel shows only items of that category and the user can move forward and backward through them.
3. **Given** an item in the wardrobe, **When** the user edits its name or category or deletes it, **Then** the carousel reflects the change immediately.
4. **Given** the user selects an unsupported or oversized file, **When** they try to upload it, **Then** the app rejects it with a clear message and the wardrobe is unchanged.

---

### User Story 2 - Track what has been worn (Priority: P2)

The user marks an item as worn after wearing it. Worn items are visibly distinguished in the carousel and can be hidden, so the user sees only items still available to wear.

**Why this priority**: This directly solves the stated pain of choosing an outfit at 6 am, and builds on the catalogue from Story 1.

**Independent Test**: Mark several items as worn, toggle the "hide worn" view, and confirm only unworn items remain visible.

**Acceptance Scenarios**:

1. **Given** an unworn item, **When** the user marks it as worn, **Then** it shows a worn indicator and the worn date is recorded.
2. **Given** some items are worn, **When** the user enables "show only available", **Then** worn items are hidden from the carousel.
3. **Given** an item was marked worn by mistake, **When** the user undoes it, **Then** it returns to available.
4. **Given** the user marks a pair of socks or other item type as worn, **When** viewing the wardrobe, **Then** the worn count for that category is visible.

---

### User Story 3 - Laundry gauge (Priority: P3)

Worn items move into a laundry pile. A gauge bar fills as the pile grows, and signals clearly when it is time to do laundry. After washing, the user marks the laundry as done, which returns all those items to available and empties the gauge.

**Why this priority**: Prevents running out of clean clothes. Depends on the worn-tracking from Story 2.

**Independent Test**: Mark items as worn until the gauge reaches its threshold, confirm the "time to do laundry" signal appears, then mark laundry done and confirm the gauge resets and items are available again.

**Acceptance Scenarios**:

1. **Given** an empty laundry pile, **When** the user marks items as worn, **Then** the gauge fills proportionally to the share of the wardrobe in the pile.
2. **Given** the gauge reaches the laundry threshold, **When** the user views the app, **Then** a clear "time to do laundry" indicator is displayed.
3. **Given** a full laundry pile, **When** the user marks laundry as done, **Then** all laundry items become available and the gauge resets to empty.
4. **Given** the user wants to wash only some items, **When** they select specific items and mark them clean, **Then** only those items return and the gauge updates accordingly.

---

### User Story 4 - Tier list for decluttering and shopping (Priority: P4)

The user ranks the items they currently own into tiers (e.g. S, A, B, C, D) via drag-and-drop or selection. Low-tier items are surfaced as donation candidates, and categories with few high-tier items or low overall counts highlight what the user may need to buy.

**Why this priority**: A periodic, strategic feature; valuable but not needed for daily use.

**Independent Test**: Rank all items into tiers, view the donation candidate list (lowest tier) and the per-category summary, and confirm the results match the rankings.

**Acceptance Scenarios**:

1. **Given** a wardrobe with items, **When** the user assigns an item to a tier, **Then** the item appears in that tier and the assignment persists across sessions.
2. **Given** items are ranked, **When** the user opens the donation list, **Then** items in the lowest tier(s) are listed and can be marked as donated, which removes them from the wardrobe.
3. **Given** items are ranked, **When** the user opens the shopping insights, **Then** each category shows its item count and tier breakdown, highlighting categories that are thin or lack top-tier items.
4. **Given** unranked items exist, **When** viewing the tier list, **Then** they appear in an "Unranked" area.

---

### Edge Cases

- Uploading a very large image or a video: the item is accepted if within limits, otherwise rejected with a message stating the limit.
- Marking an already-worn item as worn again: no duplicate laundry entry is created.
- Laundry pile is empty and the user marks laundry done: nothing changes, no error.
- Wardrobe has zero items: the gauge shows empty with guidance to add items instead of a divide-by-zero or misleading state.
- All items are worn or in laundry: the carousel shows an empty "nothing available" state with a prompt to do laundry.
- Deleting an item that is worn or in the laundry pile or ranked in a tier: it is removed everywhere and the gauge recalculates.
- Donated items are removed from the active wardrobe but kept in a history so the action can be reviewed.
- Two items with identical names or images: allowed; items are distinguished by identity, not name.

## Requirements *(mandatory)*

### Functional Requirements

- **FR-001**: Users MUST be able to upload an image (and optionally a short video) of a clothing item and assign it a category from: T-shirt, Pants, Socks, Shoes, Vest, Cap, Sunglasses.
- **FR-002**: System MUST validate uploads (supported file types and a maximum file size) and reject invalid files with a clear message.
- **FR-003**: System MUST display the wardrobe as a carousel the user can navigate forward and backward, with a category filter.
- **FR-004**: Users MUST be able to edit an item's name and category, replace its media, and delete it.
- **FR-005**: Users MUST be able to mark an item as worn, and undo that action.
- **FR-006**: System MUST visibly distinguish worn items and let the user hide them to see only available items.
- **FR-007**: System MUST record when each item was last worn.
- **FR-008**: System MUST treat worn items as part of a laundry pile and show a gauge bar representing the share of the wardrobe currently in the pile.
- **FR-009**: System MUST show a clear "time to do laundry" signal when the gauge reaches a threshold, which the user can configure (default: 60% of items).
- **FR-010**: Users MUST be able to mark all laundry as done, or mark selected items clean, returning them to available and updating the gauge.
- **FR-011**: Users MUST be able to assign each item to a tier (S, A, B, C, D) and move items between tiers, with an "Unranked" holding area.
- **FR-012**: System MUST list items in the lowest tier(s) as donation candidates and let the user mark them as donated, removing them from the active wardrobe while retaining a history.
- **FR-013**: System MUST present per-category counts and tier breakdowns so the user can identify categories to buy for.
- **FR-014**: System MUST persist all wardrobe data (items, media, worn status, laundry state, tiers) between sessions.
- **FR-015**: System MUST show helpful empty states (no items, nothing available, empty laundry).

### Key Entities

- **Clothing Item**: A single piece of clothing; has a name, category, media, worn status, last-worn date, laundry state, and tier.
- **Category**: One of T-shirt, Pants, Socks, Shoes, Vest, Cap, Sunglasses; groups items for filtering and shopping insights.
- **Laundry Pile**: The set of worn items awaiting washing; drives the gauge and its threshold.
- **Tier**: A ranking level (S–D, plus Unranked) assigned to an item; the lowest tiers define donation candidates.
- **Donation Record**: A history entry for an item that was donated, with the date.

## Success Criteria *(mandatory)*

### Measurable Outcomes

- **SC-001**: A user can add a new clothing item (upload, categorize, see it in the carousel) in under 1 minute.
- **SC-002**: A user can find and choose an available outfit item in under 30 seconds using the carousel with the available-only filter.
- **SC-003**: Marking an item as worn takes no more than 2 interactions, and the gauge reflects it immediately.
- **SC-004**: The user is told it is time to do laundry before the number of available items in any category reaches zero, in 100% of test scenarios using the default threshold.
- **SC-005**: A user can rank a 50-item wardrobe into tiers in under 10 minutes.
- **SC-006**: 90% of first-time users can complete the core flow (upload, mark worn, see laundry gauge) without instructions.
- **SC-007**: All wardrobe data is intact after closing and reopening the app.

## Assumptions

- Single user with a personal wardrobe; no accounts, sharing, or multi-user features in this version.
- The app is used mainly on a phone, but should work on a desktop browser as well.
- Media is mainly photos; short video clips are optional and subject to a reasonable size limit.
- Each item is a distinct physical piece (a pair of socks counts as one item).
- The laundry threshold is a percentage of total active items, defaulting to 60% and adjustable by the user.
- Tiers use the standard S/A/B/C/D scale; the lowest tier (D) is the default donation candidate group.
- Shopping insights are descriptive (counts and tier breakdown); automatic purchase recommendations or store links are out of scope.
- Outfit suggestions, weather integration, and cost/price tracking are out of scope for this version.
- Data is stored for the individual user; no cloud sync requirement is assumed beyond persistence between sessions on their device.
