alter table firehouse.road_closures
  alter column detour_latitude drop not null,
  alter column detour_longitude drop not null;

alter table firehouse.road_closures
  add constraint road_closures_bypass_coordinates_pair
  check ((detour_latitude is null) = (detour_longitude is null));
