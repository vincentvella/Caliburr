-- Two seeded recipes had settings that contradict their own notes. Only rows
-- that still hold the seeded values are changed.

-- Notes say decant at 8 minutes; Niche's guide puts French press at 45 and up.
update recipes r
set brew_time_s = 480, grind_setting = '45'
from grinders g
where g.id = r.grinder_id
  and g.brand = 'Niche' and g.model = 'Zero'
  and r.user_id = '00000000-0000-0000-0000-000000000001'
  and r.brew_method = 'french_press'
  and r.brew_time_s = 270 and r.grind_setting = '30';

-- 5 is espresso-fine on the Encore ESP; the notes say medium-fine.
update recipes r
set grind_setting = '15'
from grinders g
where g.id = r.grinder_id
  and g.brand = 'Baratza' and g.model = 'Encore ESP'
  and r.user_id = '00000000-0000-0000-0000-000000000001'
  and r.brew_method = 'moka_pot'
  and r.grind_setting = '5';
