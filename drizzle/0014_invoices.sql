CREATE TABLE "invoice_parties" (
	"id" serial PRIMARY KEY NOT NULL,
	"vat" text NOT NULL,
	"country_code" text DEFAULT 'GR' NOT NULL,
	"name" text NOT NULL,
	"street" text NOT NULL,
	"number" text NOT NULL,
	"city" text NOT NULL,
	"postal_code" text NOT NULL,
	"email" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	"last_used_at" timestamp with time zone
);
--> statement-breakpoint
ALTER TABLE "table_sessions" ADD COLUMN "invoice_party_id" integer;--> statement-breakpoint
CREATE UNIQUE INDEX "invoice_parties_vat_uq" ON "invoice_parties" USING btree ("country_code","vat");--> statement-breakpoint
ALTER TABLE "table_sessions" ADD CONSTRAINT "table_sessions_invoice_party_id_invoice_parties_id_fk" FOREIGN KEY ("invoice_party_id") REFERENCES "public"."invoice_parties"("id") ON DELETE no action ON UPDATE no action;