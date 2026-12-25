-- CreateEnum
CREATE TYPE "GroupOrderStatus" AS ENUM ('OPEN', 'LOCKED', 'PLACED', 'CANCELLED', 'EXPIRED');

-- CreateTable
CREATE TABLE "group_orders" (
    "id" TEXT NOT NULL,
    "share_code" TEXT NOT NULL,
    "host_user_id" TEXT NOT NULL,
    "title" TEXT NOT NULL,
    "city" TEXT NOT NULL,
    "restaurant_id" TEXT,
    "status" "GroupOrderStatus" NOT NULL DEFAULT 'OPEN',
    "order_id" TEXT,
    "expires_at" TIMESTAMP(3) NOT NULL,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "group_orders_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "group_participants" (
    "id" TEXT NOT NULL,
    "group_order_id" TEXT NOT NULL,
    "user_id" TEXT,
    "display_name" TEXT NOT NULL,
    "is_host" BOOLEAN NOT NULL DEFAULT false,
    "participant_token_hash" TEXT NOT NULL,
    "is_ready" BOOLEAN NOT NULL DEFAULT false,
    "joined_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "group_participants_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "group_cart_items" (
    "id" TEXT NOT NULL,
    "group_order_id" TEXT NOT NULL,
    "participant_id" TEXT NOT NULL,
    "dish_id" TEXT NOT NULL,
    "quantity" INTEGER NOT NULL,
    "unit_price" INTEGER NOT NULL,
    "note" TEXT,

    CONSTRAINT "group_cart_items_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "group_orders_share_code_key" ON "group_orders"("share_code");

-- CreateIndex
CREATE UNIQUE INDEX "group_orders_order_id_key" ON "group_orders"("order_id");

-- CreateIndex
CREATE INDEX "group_orders_host_user_id_status_idx" ON "group_orders"("host_user_id", "status");

-- CreateIndex
CREATE UNIQUE INDEX "group_participants_participant_token_hash_key" ON "group_participants"("participant_token_hash");

-- CreateIndex
CREATE INDEX "group_participants_group_order_id_idx" ON "group_participants"("group_order_id");

-- CreateIndex
CREATE UNIQUE INDEX "group_cart_items_group_order_id_participant_id_dish_id_key" ON "group_cart_items"("group_order_id", "participant_id", "dish_id");

-- AddForeignKey
ALTER TABLE "group_orders" ADD CONSTRAINT "group_orders_host_user_id_fkey" FOREIGN KEY ("host_user_id") REFERENCES "users"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "group_orders" ADD CONSTRAINT "group_orders_restaurant_id_fkey" FOREIGN KEY ("restaurant_id") REFERENCES "restaurants"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "group_orders" ADD CONSTRAINT "group_orders_order_id_fkey" FOREIGN KEY ("order_id") REFERENCES "orders"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "group_participants" ADD CONSTRAINT "group_participants_group_order_id_fkey" FOREIGN KEY ("group_order_id") REFERENCES "group_orders"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "group_participants" ADD CONSTRAINT "group_participants_user_id_fkey" FOREIGN KEY ("user_id") REFERENCES "users"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "group_cart_items" ADD CONSTRAINT "group_cart_items_group_order_id_fkey" FOREIGN KEY ("group_order_id") REFERENCES "group_orders"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "group_cart_items" ADD CONSTRAINT "group_cart_items_participant_id_fkey" FOREIGN KEY ("participant_id") REFERENCES "group_participants"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "group_cart_items" ADD CONSTRAINT "group_cart_items_dish_id_fkey" FOREIGN KEY ("dish_id") REFERENCES "dishes"("id") ON DELETE CASCADE ON UPDATE CASCADE;
