-- Optional inventory classification, separate from the existing issue categories.
alter table public.inventory_equipment
  add column equipment_group text
  constraint inventory_equipment_group_check check (equipment_group in (
    'nozzles', 'hose', 'hand_tools', 'power_tools', 'rescue', 'ladders', 'lighting', 'radios', 'medical', 'air', 'ppe', 'hazmat', 'other'
  ));
