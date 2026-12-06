-- Run only by a database administrator after the buyer migration has been rehearsed.
-- Provision hlebno_storefront separately as LOGIN with a secret from the environment manager.
-- Never use the main owner's database role in the storefront deployment.
BEGIN;
DO $checks$
DECLARE role_oid oid;
BEGIN
  SELECT oid INTO role_oid FROM pg_roles WHERE rolname='hlebno_storefront' AND rolcanlogin
    AND NOT (rolsuper OR rolcreatedb OR rolcreaterole OR rolreplication OR rolbypassrls);
  IF role_oid IS NULL OR EXISTS (SELECT 1 FROM pg_auth_members WHERE member=role_oid)
     OR EXISTS (SELECT 1 FROM pg_class WHERE relowner=role_oid)
     OR EXISTS (SELECT 1 FROM pg_namespace WHERE nspowner=role_oid)
  THEN RAISE EXCEPTION 'Expected a dedicated restricted login without memberships or ownership'; END IF;
  IF has_any_column_privilege(role_oid,'public."User"','SELECT,INSERT,UPDATE,REFERENCES')
     OR has_any_column_privilege(role_oid,'public."Transaction"','SELECT,INSERT,UPDATE,REFERENCES')
     OR has_any_column_privilege(role_oid,'public."RateLimitBucket"','SELECT,INSERT,UPDATE,REFERENCES')
     OR has_schema_privilege(role_oid,'public','CREATE')
  THEN RAISE EXCEPTION 'Gateway login already has incompatible elevated grants'; END IF;
END
$checks$;
GRANT USAGE ON SCHEMA public TO hlebno_storefront;
GRANT SELECT, INSERT, UPDATE, DELETE ON public."StorefrontChallenge", public."StorefrontSession",
  public."StorefrontRateLimitBucket" TO hlebno_storefront;
GRANT SELECT, INSERT ON public."StorefrontAccount" TO hlebno_storefront;
DROP POLICY IF EXISTS storefront_gateway_access ON public."StorefrontChallenge";
CREATE POLICY storefront_gateway_access ON public."StorefrontChallenge" TO hlebno_storefront USING (true) WITH CHECK (true);
DROP POLICY IF EXISTS storefront_gateway_access ON public."StorefrontSession";
CREATE POLICY storefront_gateway_access ON public."StorefrontSession" TO hlebno_storefront USING (true) WITH CHECK (true);
DROP POLICY IF EXISTS storefront_gateway_access ON public."StorefrontAccount";
CREATE POLICY storefront_gateway_access ON public."StorefrontAccount" TO hlebno_storefront USING (true) WITH CHECK (true);
DROP POLICY IF EXISTS storefront_gateway_access ON public."StorefrontRateLimitBucket";
CREATE POLICY storefront_gateway_access ON public."StorefrontRateLimitBucket" TO hlebno_storefront USING (true) WITH CHECK (true);

GRANT SELECT ("id","name","pdConsent"), INSERT ("id","name","email","pdConsent","pdConsentAt","updatedAt"),
  UPDATE ("name","updatedAt") ON public."Customer" TO hlebno_storefront;
GRANT SELECT ("id","name","status","address","legalEntityId") ON public."Outlet" TO hlebno_storefront;
GRANT SELECT ("id","name","priceKop","showOnSite","isActive","isWeighted","outletIds") ON public."Product" TO hlebno_storefront;
GRANT SELECT ("id","number","status","totalKop","isDelivery","createdAt","externalId","customerId","source"),
  INSERT ("id","externalId","customerId","source","legalEntityId","outletId","recipientName","recipientPhone",
          "isDelivery","address","totalKop","comment","updatedAt") ON public."Order" TO hlebno_storefront;
GRANT USAGE ON SEQUENCE public."Order_number_seq" TO hlebno_storefront;
GRANT INSERT ("id","orderId","productId","name","qtyMilli","priceKop","amountKop"), SELECT ("id")
  ON public."OrderLine" TO hlebno_storefront;
COMMIT;
