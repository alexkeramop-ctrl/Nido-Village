ALTER TABLE "categories" ADD COLUMN "ticket" boolean DEFAULT false NOT NULL;--> statement-breakpoint
ALTER TABLE "employees" ADD COLUMN "register_id" integer;--> statement-breakpoint
ALTER TABLE "registers" ADD COLUMN "category_ids" jsonb;--> statement-breakpoint
ALTER TABLE "employees" ADD CONSTRAINT "employees_register_id_registers_id_fk" FOREIGN KEY ("register_id") REFERENCES "public"."registers"("id") ON DELETE no action ON UPDATE no action;