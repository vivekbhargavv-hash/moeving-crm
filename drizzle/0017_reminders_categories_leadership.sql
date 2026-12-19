-- Stale-deal reminders, vehicle categories and leadership links (Dec 2026).
--
-- Additive only: three new columns on organizations, one on vehicle_types, one
-- new enum and one new table. Nothing existing is changed or removed except
-- that vehicle_types.category is filled in once from each type's name. Safe to
-- apply BEFORE the code that reads it deploys, and it must be: the Pipeline
-- reads organizations.stale_after_days, and Forecast, Deployments and Master
-- data read vehicle_types.category, on every load.
--
-- What it adds:
--   organizations.stale_after_days     days with no note or stage change before
--                                      an open deal "needs an update" (Admin)
--   organizations.stale_push_sent_on   the India date the daily phone reminder
--   organizations.stale_email_sent_on  and the weekly email last went out, so a
--                                      schedule delivered twice sends once
--   vehicle_category (1t, 1_7t, hcv)   the three groups leadership reads demand in
--   vehicle_types.category             which group a vehicle type belongs to
--   leadership_links                   no-login, view-only links to the demand page
--
-- The UPDATE files each existing vehicle type by its name: Tata Ace / 1T into
-- 1T; Switch, Eicher, Montra / 1.7T into 1.7T; Ultra / HCV into HCV. Anything it
-- cannot place stays null and shows as "No category" until an admin picks one
-- in Master data. Re-running that one statement changes nothing new.

ALTER TABLE "organizations" ADD COLUMN "stale_after_days" integer DEFAULT 7 NOT NULL;--> statement-breakpoint
ALTER TABLE "organizations" ADD CONSTRAINT "organizations_stale_after_days_range" CHECK ("organizations"."stale_after_days" between 1 and 90);--> statement-breakpoint
ALTER TABLE "organizations" ADD COLUMN "stale_push_sent_on" date;--> statement-breakpoint
ALTER TABLE "organizations" ADD COLUMN "stale_email_sent_on" date;--> statement-breakpoint

CREATE TYPE "public"."vehicle_category" AS ENUM('1t', '1_7t', 'hcv');--> statement-breakpoint
ALTER TABLE "vehicle_types" ADD COLUMN "category" "vehicle_category";--> statement-breakpoint
UPDATE "vehicle_types" SET "category" = (CASE
  WHEN "name" ~* '(ultra|hcv)' THEN 'hcv'
  WHEN "name" ~* '(1\.7|switch|eicher|montra)' THEN '1_7t'
  WHEN "name" ~* '(\m1\s*t\M|1 tonne|tata ace|\mace\M)' THEN '1t'
END)::"vehicle_category" WHERE "category" IS NULL;--> statement-breakpoint

CREATE TABLE "leadership_links" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"organization_id" uuid NOT NULL,
	"label" text NOT NULL,
	"token" text NOT NULL,
	"created_by_user_id" uuid,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"last_viewed_at" timestamp with time zone,
	"view_count" integer DEFAULT 0 NOT NULL,
	"revoked_at" timestamp with time zone
);--> statement-breakpoint
ALTER TABLE "leadership_links" ADD CONSTRAINT "leadership_links_organization_id_organizations_id_fk" FOREIGN KEY ("organization_id") REFERENCES "public"."organizations"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "leadership_links" ADD CONSTRAINT "leadership_links_created_by_user_id_users_id_fk" FOREIGN KEY ("created_by_user_id") REFERENCES "public"."users"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "leadership_links_token_idx" ON "leadership_links" USING btree ("token");--> statement-breakpoint
CREATE INDEX "leadership_links_org_idx" ON "leadership_links" USING btree ("organization_id");
