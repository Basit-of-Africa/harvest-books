ALTER TABLE "businesses" ADD COLUMN "modules" jsonb DEFAULT '["petty","inventory","wages","assets","reports","invoicing"]'::jsonb NOT NULL;--> statement-breakpoint
-- Existing businesses keep every module they already use.
UPDATE "businesses" b SET "modules" = b."modules" || '["payments"]'::jsonb WHERE b."pay_provider" <> 'none' OR EXISTS (SELECT 1 FROM "payments" p WHERE p."business_id" = b."id");--> statement-breakpoint
UPDATE "businesses" b SET "modules" = b."modules" || '["reminders"]'::jsonb WHERE b."reminders_on" OR EXISTS (SELECT 1 FROM "invoice_reminders" r WHERE r."business_id" = b."id");--> statement-breakpoint
UPDATE "businesses" b SET "modules" = b."modules" || '["bank"]'::jsonb WHERE EXISTS (SELECT 1 FROM "bank_statements" s WHERE s."business_id" = b."id");--> statement-breakpoint
UPDATE "businesses" b SET "modules" = b."modules" || '["payroll"]'::jsonb WHERE EXISTS (SELECT 1 FROM "employees" e WHERE e."business_id" = b."id");--> statement-breakpoint
UPDATE "businesses" b SET "modules" = b."modules" || '["tax"]'::jsonb WHERE EXISTS (SELECT 1 FROM "vat_returns" v WHERE v."business_id" = b."id") OR EXISTS (SELECT 1 FROM "purchases" p WHERE p."business_id" = b."id" AND p."wht_type" <> 'None') OR EXISTS (SELECT 1 FROM "sales" s WHERE s."business_id" = b."id" AND s."wht_type" <> 'None');
