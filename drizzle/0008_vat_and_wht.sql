CREATE TABLE "vat_returns" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"business_id" uuid NOT NULL,
	"period" text NOT NULL,
	"output" numeric(16, 2) NOT NULL,
	"input" numeric(16, 2) NOT NULL,
	"credit_bf" numeric(16, 2) DEFAULT 0 NOT NULL,
	"payable" numeric(16, 2) NOT NULL,
	"credit_cf" numeric(16, 2) DEFAULT 0 NOT NULL,
	"reference" text DEFAULT '' NOT NULL,
	"filed_by" uuid,
	"filed_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
ALTER TABLE "purchases" ADD COLUMN "wht_type" text DEFAULT 'None' NOT NULL;--> statement-breakpoint
ALTER TABLE "sales" ADD COLUMN "wht_type" text DEFAULT 'None' NOT NULL;--> statement-breakpoint
ALTER TABLE "vat_returns" ADD CONSTRAINT "vat_returns_business_id_businesses_id_fk" FOREIGN KEY ("business_id") REFERENCES "public"."businesses"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "vat_returns" ADD CONSTRAINT "vat_returns_filed_by_users_id_fk" FOREIGN KEY ("filed_by") REFERENCES "public"."users"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "vat_returns_biz_period_idx" ON "vat_returns" USING btree ("business_id","period");--> statement-breakpoint
INSERT INTO "accounts" ("business_id", "code", "name", "type", "system")
SELECT b."id", v.code, v.name, v.type::"account_type", true FROM "businesses" b
CROSS JOIN (VALUES ('1310', 'WHT credit notes receivable', 'asset'), ('2360', 'Withholding tax payable', 'liability')) AS v(code, name, type)
ON CONFLICT ("business_id", "code") DO NOTHING;
