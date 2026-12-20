-- Operator 20/12: every Settings → CLI VPN route is a browser route (cliEgressRouteIds / FREELANCE_EGRESS_ROUTES); the API validates the id, so no fixed CHECK list can refuse Azure, UpCloud, Civo host2 or Hetzner.
ALTER TABLE pane_browser_routes DROP CONSTRAINT IF EXISTS pane_browser_routes_route_check;
