CREATE TABLE "hygiene_docs" (
	"id" serial PRIMARY KEY NOT NULL,
	"kind" text DEFAULT 'other' NOT NULL,
	"title" text NOT NULL,
	"person" text,
	"issued_on" text,
	"expires_on" text,
	"note" text,
	"active" boolean DEFAULT true NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "hygiene_logs" (
	"id" serial PRIMARY KEY NOT NULL,
	"kind" text NOT NULL,
	"unit_id" integer,
	"task_id" integer,
	"value_c" numeric(5, 1),
	"ok" boolean DEFAULT true NOT NULL,
	"details" jsonb,
	"note" text,
	"employee_id" integer NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"voided_at" timestamp with time zone,
	"void_reason" text,
	"voided_by" integer
);
--> statement-breakpoint
CREATE TABLE "hygiene_tasks" (
	"id" serial PRIMARY KEY NOT NULL,
	"name" text NOT NULL,
	"area" text DEFAULT 'Κουζίνα' NOT NULL,
	"frequency" text DEFAULT 'daily' NOT NULL,
	"instructions" text,
	"active" boolean DEFAULT true NOT NULL,
	"sort" integer DEFAULT 0 NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "hygiene_units" (
	"id" serial PRIMARY KEY NOT NULL,
	"name" text NOT NULL,
	"kind" text DEFAULT 'fridge' NOT NULL,
	"min_c" numeric(5, 1),
	"max_c" numeric(5, 1),
	"active" boolean DEFAULT true NOT NULL,
	"sort" integer DEFAULT 0 NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
ALTER TABLE "hygiene_logs" ADD CONSTRAINT "hygiene_logs_unit_id_hygiene_units_id_fk" FOREIGN KEY ("unit_id") REFERENCES "public"."hygiene_units"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "hygiene_logs" ADD CONSTRAINT "hygiene_logs_task_id_hygiene_tasks_id_fk" FOREIGN KEY ("task_id") REFERENCES "public"."hygiene_tasks"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "hygiene_logs" ADD CONSTRAINT "hygiene_logs_employee_id_employees_id_fk" FOREIGN KEY ("employee_id") REFERENCES "public"."employees"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "hygiene_logs" ADD CONSTRAINT "hygiene_logs_voided_by_employees_id_fk" FOREIGN KEY ("voided_by") REFERENCES "public"."employees"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "hygiene_logs_kind_time_idx" ON "hygiene_logs" USING btree ("kind","created_at");--> statement-breakpoint
CREATE INDEX "hygiene_logs_time_idx" ON "hygiene_logs" USING btree ("created_at");