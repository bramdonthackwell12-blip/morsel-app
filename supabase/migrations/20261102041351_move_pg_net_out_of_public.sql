-- pg_net can't be relocated, so recreate it. The net.* functions keep their schema.
drop extension pg_net;
create extension pg_net with schema extensions;
