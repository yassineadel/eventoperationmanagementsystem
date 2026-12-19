-- Guest invitations: a per-event quota of free, named invitations (Family or Friends), each emailed
-- with its own QR code and scanned at the gate like a ticket. Invitations do not use ticket capacity.

-- CreateEnum
CREATE TYPE "InvitationGroup" AS ENUM ('FAMILY', 'FRIENDS');

-- CreateEnum
CREATE TYPE "InvitationStatus" AS ENUM ('VALID', 'USED', 'CANCELLED');

-- AlterEnum
ALTER TYPE "ScanRejectReason" ADD VALUE 'INVITATION_CANCELLED';

-- AlterTable
ALTER TABLE "events" ADD COLUMN     "invitation_quota" INTEGER NOT NULL DEFAULT 0;

-- AlterTable
ALTER TABLE "scan_records" ADD COLUMN     "invitation_id" UUID;

-- CreateTable
CREATE TABLE "invitations" (
    "id" UUID NOT NULL,
    "event_id" UUID NOT NULL,
    "guest_name" VARCHAR(200) NOT NULL,
    "guest_email" VARCHAR(255) NOT NULL,
    "group" "InvitationGroup" NOT NULL,
    "qr_token" VARCHAR(128) NOT NULL,
    "status" "InvitationStatus" NOT NULL DEFAULT 'VALID',
    "used_at" TIMESTAMPTZ(6),
    "cancelled_at" TIMESTAMPTZ(6),
    "emailed_at" TIMESTAMPTZ(6),
    "email_error" VARCHAR(300),
    "sent_by_id" UUID NOT NULL,
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(6) NOT NULL,

    CONSTRAINT "invitations_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "invitations_qr_token_key" ON "invitations"("qr_token");

-- CreateIndex
CREATE INDEX "invitations_event_id_status_idx" ON "invitations"("event_id", "status");

-- CreateIndex
CREATE INDEX "invitations_event_id_updated_at_idx" ON "invitations"("event_id", "updated_at");

-- CreateIndex
CREATE INDEX "scan_records_invitation_id_idx" ON "scan_records"("invitation_id");

-- AddForeignKey
ALTER TABLE "scan_records" ADD CONSTRAINT "scan_records_invitation_id_fkey" FOREIGN KEY ("invitation_id") REFERENCES "invitations"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "invitations" ADD CONSTRAINT "invitations_event_id_fkey" FOREIGN KEY ("event_id") REFERENCES "events"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "invitations" ADD CONSTRAINT "invitations_sent_by_id_fkey" FOREIGN KEY ("sent_by_id") REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

