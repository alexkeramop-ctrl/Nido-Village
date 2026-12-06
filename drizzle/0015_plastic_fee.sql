ALTER TABLE "order_items" ADD COLUMN "plastic_pieces" integer DEFAULT 0 NOT NULL;--> statement-breakpoint
ALTER TABLE "order_items" ADD COLUMN "plastic_fee_cents" integer DEFAULT 0 NOT NULL;--> statement-breakpoint
ALTER TABLE "products" ADD COLUMN "plastic_pieces" integer DEFAULT 0 NOT NULL;