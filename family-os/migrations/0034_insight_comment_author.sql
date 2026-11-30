-- 提案へのコメントを家庭秘書(頼み先の AI)が書いたとき、その名前。member_id は NULL(src/insight-reply.ts)
ALTER TABLE insight_comments ADD COLUMN author TEXT;
