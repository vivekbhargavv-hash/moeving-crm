-- Fleet & plan (Vivek, Dec 2026): the fleet MoEVing owns by city and vehicle
-- category, and the month-end plan, both typed in by Admin. Feeds the
-- leadership page's Plan vs actual.

CREATE TABLE "fleet_inventory" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"organization_id" uuid NOT NULL,
	"city_id" uuid NOT NULL,
	"category" "vehicle_category" NOT NULL,
	"owned" integer DEFAULT 0 NOT NULL,
	"deployed" integer DEFAULT 0 NOT NULL,
	"assigned" integer DEFAULT 0 NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_by_user_id" uuid,
	CONSTRAINT "fleet_inventory_counts_valid" CHECK ("owned" >= 0 and "deployed" >= 0 and "assigned" >= 0 and "deployed" + "assigned" <= "owned")
);--> statement-breakpoint
ALTER TABLE "fleet_inventory" ADD CONSTRAINT "fleet_inventory_organization_id_organizations_id_fk" FOREIGN KEY ("organization_id") REFERENCES "public"."organizations"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "fleet_inventory" ADD CONSTRAINT "fleet_inventory_city_id_cities_id_fk" FOREIGN KEY ("city_id") REFERENCES "public"."cities"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "fleet_inventory" ADD CONSTRAINT "fleet_inventory_updated_by_user_id_users_id_fk" FOREIGN KEY ("updated_by_user_id") REFERENCES "public"."users"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "fleet_inventory_org_city_cat_idx" ON "fleet_inventory" USING btree ("organization_id","city_id","category");--> statement-breakpoint

CREATE TABLE "fleet_plan" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"organization_id" uuid NOT NULL,
	"month" date NOT NULL,
	"category" "vehicle_category" NOT NULL,
	"target" integer,
	"arriving" integer,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_by_user_id" uuid,
	CONSTRAINT "fleet_plan_counts_valid" CHECK (("target" is null or "target" >= 0) and ("arriving" is null or "arriving" >= 0) and extract(day from "month") = 1)
);--> statement-breakpoint
ALTER TABLE "fleet_plan" ADD CONSTRAINT "fleet_plan_organization_id_organizations_id_fk" FOREIGN KEY ("organization_id") REFERENCES "public"."organizations"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "fleet_plan" ADD CONSTRAINT "fleet_plan_updated_by_user_id_users_id_fk" FOREIGN KEY ("updated_by_user_id") REFERENCES "public"."users"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "fleet_plan_org_month_cat_idx" ON "fleet_plan" USING btree ("organization_id","month","category");
