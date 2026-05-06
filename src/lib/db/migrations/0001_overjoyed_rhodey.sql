ALTER TABLE "bootstrap_token" DISABLE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE "challenge" DISABLE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE "passkey_credential" DISABLE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE "session" DISABLE ROW LEVEL SECURITY;--> statement-breakpoint
DROP TABLE "bootstrap_token" CASCADE;--> statement-breakpoint
DROP TABLE "challenge" CASCADE;--> statement-breakpoint
DROP TABLE "passkey_credential" CASCADE;--> statement-breakpoint
DROP TABLE "session" CASCADE;--> statement-breakpoint
ALTER TABLE "user" ALTER COLUMN "id" DROP DEFAULT;
--> statement-breakpoint
ALTER TABLE "user" ADD CONSTRAINT "user_id_auth_users_fk" FOREIGN KEY ("id") REFERENCES auth.users(id) ON DELETE CASCADE;
--> statement-breakpoint
CREATE OR REPLACE FUNCTION public.handle_new_user()
RETURNS trigger AS $$
BEGIN
  INSERT INTO public."user" (id) VALUES (NEW.id);
  RETURN NEW;
END;
$$ LANGUAGE plpgsql SECURITY DEFINER;
--> statement-breakpoint
CREATE TRIGGER on_auth_user_created
  AFTER INSERT ON auth.users
  FOR EACH ROW EXECUTE PROCEDURE public.handle_new_user();