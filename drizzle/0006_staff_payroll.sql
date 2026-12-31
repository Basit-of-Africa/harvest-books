CREATE TABLE "employees" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"business_id" uuid NOT NULL,
	"staff_id" text DEFAULT '' NOT NULL,
	"name" text NOT NULL,
	"email" text DEFAULT '' NOT NULL,
	"phone" text DEFAULT '' NOT NULL,
	"job_title" text DEFAULT '' NOT NULL,
	"tax_state" text DEFAULT '' NOT NULL,
	"start_date" date,
	"end_date" date,
	"basic" numeric(16, 2) DEFAULT 0 NOT NULL,
	"housing" numeric(16, 2) DEFAULT 0 NOT NULL,
	"transport" numeric(16, 2) DEFAULT 0 NOT NULL,
	"other_allowances" numeric(16, 2) DEFAULT 0 NOT NULL,
	"annual_rent" numeric(16, 2) DEFAULT 0 NOT NULL,
	"annual_reliefs" numeric(16, 2) DEFAULT 0 NOT NULL,
	"pension" boolean DEFAULT true NOT NULL,
	"nhf" boolean DEFAULT true NOT NULL,
	"sensitive" text DEFAULT '' NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "payroll_lines" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"business_id" uuid NOT NULL,
	"run_id" uuid NOT NULL,
	"employee_id" uuid NOT NULL,
	"name" text NOT NULL,
	"staff_id" text DEFAULT '' NOT NULL,
	"tax_state" text DEFAULT '' NOT NULL,
	"basic" numeric(16, 2) DEFAULT 0 NOT NULL,
	"housing" numeric(16, 2) DEFAULT 0 NOT NULL,
	"transport" numeric(16, 2) DEFAULT 0 NOT NULL,
	"other_allowances" numeric(16, 2) DEFAULT 0 NOT NULL,
	"one_off" numeric(16, 2) DEFAULT 0 NOT NULL,
	"one_off_note" text DEFAULT '' NOT NULL,
	"other_deductions" numeric(16, 2) DEFAULT 0 NOT NULL,
	"deduction_note" text DEFAULT '' NOT NULL,
	"annual_rent" numeric(16, 2) DEFAULT 0 NOT NULL,
	"annual_reliefs" numeric(16, 2) DEFAULT 0 NOT NULL,
	"pension_on" boolean DEFAULT true NOT NULL,
	"nhf_on" boolean DEFAULT true NOT NULL,
	"gross" numeric(16, 2) DEFAULT 0 NOT NULL,
	"pension_employee" numeric(16, 2) DEFAULT 0 NOT NULL,
	"pension_employer" numeric(16, 2) DEFAULT 0 NOT NULL,
	"nhf" numeric(16, 2) DEFAULT 0 NOT NULL,
	"rent_relief" numeric(16, 2) DEFAULT 0 NOT NULL,
	"chargeable" numeric(16, 2) DEFAULT 0 NOT NULL,
	"paye" numeric(16, 2) DEFAULT 0 NOT NULL,
	"exempt" boolean DEFAULT false NOT NULL,
	"nsitf" numeric(16, 2) DEFAULT 0 NOT NULL,
	"net" numeric(16, 2) DEFAULT 0 NOT NULL,
	"employer_cost" numeric(16, 2) DEFAULT 0 NOT NULL
);
--> statement-breakpoint
CREATE TABLE "payroll_runs" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"business_id" uuid NOT NULL,
	"period" text NOT NULL,
	"pay_date" date NOT NULL,
	"status" text DEFAULT 'draft' NOT NULL,
	"settings" jsonb NOT NULL,
	"approved_at" timestamp with time zone,
	"approved_by" uuid,
	"created_by" uuid,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
ALTER TABLE "businesses" ADD COLUMN "payroll_settings" jsonb;--> statement-breakpoint
ALTER TABLE "employees" ADD CONSTRAINT "employees_business_id_businesses_id_fk" FOREIGN KEY ("business_id") REFERENCES "public"."businesses"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "payroll_lines" ADD CONSTRAINT "payroll_lines_business_id_businesses_id_fk" FOREIGN KEY ("business_id") REFERENCES "public"."businesses"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "payroll_lines" ADD CONSTRAINT "payroll_lines_run_id_payroll_runs_id_fk" FOREIGN KEY ("run_id") REFERENCES "public"."payroll_runs"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "payroll_lines" ADD CONSTRAINT "payroll_lines_employee_id_employees_id_fk" FOREIGN KEY ("employee_id") REFERENCES "public"."employees"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "payroll_runs" ADD CONSTRAINT "payroll_runs_business_id_businesses_id_fk" FOREIGN KEY ("business_id") REFERENCES "public"."businesses"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "payroll_runs" ADD CONSTRAINT "payroll_runs_approved_by_users_id_fk" FOREIGN KEY ("approved_by") REFERENCES "public"."users"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "payroll_runs" ADD CONSTRAINT "payroll_runs_created_by_users_id_fk" FOREIGN KEY ("created_by") REFERENCES "public"."users"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "employees_biz_idx" ON "employees" USING btree ("business_id","name");--> statement-breakpoint
CREATE UNIQUE INDEX "payroll_lines_emp_idx" ON "payroll_lines" USING btree ("run_id","employee_id");--> statement-breakpoint
CREATE INDEX "payroll_lines_biz_idx" ON "payroll_lines" USING btree ("business_id","employee_id");--> statement-breakpoint
CREATE UNIQUE INDEX "payroll_runs_period_idx" ON "payroll_runs" USING btree ("business_id","period");