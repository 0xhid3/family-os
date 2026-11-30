-- LINE の会話の履歴(src/agent.ts が使っていた)。LINE の受け口をなくしたので要らない
DROP INDEX IF EXISTS messages_chat;
DROP TABLE IF EXISTS messages;
