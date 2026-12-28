-- Fellow's outer ring runs 1-11 in 0.25 steps, so four clicks per number.
update grinders
set adjustment_type = 'micro_stepped', steps_per_unit = 4
where brand = 'Fellow' and model = 'Opus'
  and adjustment_type = 'stepped' and steps_per_unit is null;
