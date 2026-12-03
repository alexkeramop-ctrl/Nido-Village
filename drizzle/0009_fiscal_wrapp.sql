ALTER TABLE "fiscal_documents" ADD COLUMN "external_id" text;--> statement-breakpoint
ALTER TABLE "fiscal_documents" ADD COLUMN "provider_ref" text;--> statement-breakpoint
ALTER TABLE "fiscal_documents" ADD COLUMN "attempts" integer DEFAULT 0 NOT NULL;--> statement-breakpoint
ALTER TABLE "fiscal_documents" ADD COLUMN "register_id" integer;--> statement-breakpoint
ALTER TABLE "registers" ADD COLUMN "receipt_station_id" integer;--> statement-breakpoint
ALTER TABLE "fiscal_documents" ADD CONSTRAINT "fiscal_documents_register_id_registers_id_fk" FOREIGN KEY ("register_id") REFERENCES "public"."registers"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "registers" ADD CONSTRAINT "registers_receipt_station_id_print_stations_id_fk" FOREIGN KEY ("receipt_station_id") REFERENCES "public"."print_stations"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "fiscal_status_idx" ON "fiscal_documents" USING btree ("status");--> statement-breakpoint
ALTER TABLE "fiscal_documents" ADD CONSTRAINT "fiscal_documents_externalId_unique" UNIQUE("external_id");