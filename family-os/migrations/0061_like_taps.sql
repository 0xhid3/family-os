-- いいねは押すたびに増やす(1人1つではなく、押した回数を持つ)。行は今までどおり1人1行で、回数を taps に足していく
ALTER TABLE photo_likes ADD COLUMN taps INTEGER NOT NULL DEFAULT 1 CHECK (taps >= 1);
ALTER TABLE feed_likes ADD COLUMN taps INTEGER NOT NULL DEFAULT 1 CHECK (taps >= 1);
