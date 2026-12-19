-- Admin access: console sections per website admin, abilities per scanner app admin, app accounts
-- linked to a website admin (super admins get full app access through it), and invitations that
-- can be sent from the app as well as the website.

-- CreateEnum
CREATE TYPE "AdminPermission" AS ENUM ('DASHBOARD', 'EVENTS', 'INVITATIONS', 'ORDERS_TICKETS', 'REFUNDS', 'CUSTOMERS', 'VENUES', 'GATE_STAFF', 'ACTIVITY');

-- CreateEnum
CREATE TYPE "AppPermission" AS ENUM ('SCAN', 'GUEST_LIST', 'SEND_INVITATIONS', 'RESEND_INVITATIONS');

-- DropForeignKey
ALTER TABLE "invitations" DROP CONSTRAINT "invitations_sent_by_id_fkey";

-- AlterTable
ALTER TABLE "users" ADD COLUMN     "admin_permissions" "AdminPermission"[] DEFAULT ARRAY[]::"AdminPermission"[];

-- AlterTable
ALTER TABLE "staff_accounts" ADD COLUMN     "app_permissions" "AppPermission"[] DEFAULT ARRAY[]::"AppPermission"[],
ADD COLUMN     "linked_user_id" UUID;

-- AlterTable
ALTER TABLE "invitations" ADD COLUMN     "sent_by_staff_id" UUID,
ALTER COLUMN "sent_by_id" DROP NOT NULL;

-- CreateIndex
CREATE UNIQUE INDEX "staff_accounts_linked_user_id_key" ON "staff_accounts"("linked_user_id");

-- AddForeignKey
ALTER TABLE "staff_accounts" ADD CONSTRAINT "staff_accounts_linked_user_id_fkey" FOREIGN KEY ("linked_user_id") REFERENCES "users"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "invitations" ADD CONSTRAINT "invitations_sent_by_id_fkey" FOREIGN KEY ("sent_by_id") REFERENCES "users"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "invitations" ADD CONSTRAINT "invitations_sent_by_staff_id_fkey" FOREIGN KEY ("sent_by_staff_id") REFERENCES "staff_accounts"("id") ON DELETE SET NULL ON UPDATE CASCADE;


-- An invitation has at most one sender: a website admin or an app staff member
ALTER TABLE "invitations" ADD CONSTRAINT "invitations_one_sender" CHECK ("sent_by_id" IS NULL OR "sent_by_staff_id" IS NULL);
