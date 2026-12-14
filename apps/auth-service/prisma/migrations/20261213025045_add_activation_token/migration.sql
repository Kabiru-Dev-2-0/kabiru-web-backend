-- CreateTable
CREATE TABLE "activation_token" (
    "id" UUID NOT NULL,
    "user_id" UUID NOT NULL,
    "token_hash" CHAR(64) NOT NULL,
    "expires_at" TIMESTAMPTZ(6) NOT NULL,
    "used_at" TIMESTAMPTZ(6),
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "activation_token_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "activation_token_token_hash_key" ON "activation_token"("token_hash");

-- CreateIndex
CREATE INDEX "activation_token_user_id_idx" ON "activation_token"("user_id");

-- AddForeignKey
ALTER TABLE "activation_token" ADD CONSTRAINT "activation_token_user_id_fkey" FOREIGN KEY ("user_id") REFERENCES "app_user"("id") ON DELETE CASCADE ON UPDATE CASCADE;
