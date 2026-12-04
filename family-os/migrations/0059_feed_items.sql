-- タイムラインの表(feed_items)。scripts/schema/feed.mjs で作った(直すときはそちらを直して作り直す)
-- タイムラインを読むたびに19の表を新しい順に引いて並べていたのを、この表を新しい順に30件読んで、中身だけ元の表から引くようにする。
-- 元の表のトリガーが、行が増えた・直った・消えたときに投稿を作り直す。最後に今ある投稿を全部書き込む
CREATE TABLE feed_items (
  type     TEXT NOT NULL,
  item_id  INTEGER NOT NULL,
  grp      TEXT NOT NULL,
  at       TEXT NOT NULL,
  dept     TEXT,
  audience TEXT,
  owner_id INTEGER,
  PRIMARY KEY (type, item_id)
) STRICT, WITHOUT ROWID;
CREATE INDEX feed_items_at ON feed_items (at);
CREATE INDEX feed_items_grp ON feed_items (grp, at);
CREATE TRIGGER tasks_feed_insert AFTER INSERT ON tasks FOR EACH ROW
BEGIN
  DELETE FROM feed_items WHERE type IN ('task_added', 'task_done') AND item_id = NEW.id;
  INSERT INTO feed_items (type, item_id, grp, at, dept, audience, owner_id) SELECT 'task_added', id, 'tasks', created_at, department_id, NULL, NULL FROM tasks WHERE id = NEW.id AND created_at IS NOT NULL AND (recurrence_of IS NULL);
  INSERT INTO feed_items (type, item_id, grp, at, dept, audience, owner_id) SELECT 'task_done', id, 'tasks', completed_at, department_id, NULL, NULL FROM tasks WHERE id = NEW.id AND completed_at IS NOT NULL AND (status = 'done');
END;
CREATE TRIGGER tasks_feed_update AFTER UPDATE OF created_at, completed_at, status, department_id, recurrence_of ON tasks FOR EACH ROW
BEGIN
  DELETE FROM feed_items WHERE type IN ('task_added', 'task_done') AND item_id = OLD.id;
  DELETE FROM feed_items WHERE type IN ('task_added', 'task_done') AND item_id = NEW.id;
  INSERT INTO feed_items (type, item_id, grp, at, dept, audience, owner_id) SELECT 'task_added', id, 'tasks', created_at, department_id, NULL, NULL FROM tasks WHERE id = NEW.id AND created_at IS NOT NULL AND (recurrence_of IS NULL);
  INSERT INTO feed_items (type, item_id, grp, at, dept, audience, owner_id) SELECT 'task_done', id, 'tasks', completed_at, department_id, NULL, NULL FROM tasks WHERE id = NEW.id AND completed_at IS NOT NULL AND (status = 'done');
END;
CREATE TRIGGER tasks_feed_delete AFTER DELETE ON tasks FOR EACH ROW
BEGIN
  DELETE FROM feed_items WHERE type IN ('task_added', 'task_done') AND item_id = OLD.id;
END;
CREATE TRIGGER events_feed_insert AFTER INSERT ON events FOR EACH ROW
BEGIN
  DELETE FROM feed_items WHERE type IN ('event_added') AND item_id = NEW.id;
  INSERT INTO feed_items (type, item_id, grp, at, dept, audience, owner_id) SELECT 'event_added', id, 'events', created_at, department_id, NULL, NULL FROM events WHERE id = NEW.id AND created_at IS NOT NULL;
END;
CREATE TRIGGER events_feed_update AFTER UPDATE OF created_at, department_id ON events FOR EACH ROW
BEGIN
  DELETE FROM feed_items WHERE type IN ('event_added') AND item_id = OLD.id;
  DELETE FROM feed_items WHERE type IN ('event_added') AND item_id = NEW.id;
  INSERT INTO feed_items (type, item_id, grp, at, dept, audience, owner_id) SELECT 'event_added', id, 'events', created_at, department_id, NULL, NULL FROM events WHERE id = NEW.id AND created_at IS NOT NULL;
END;
CREATE TRIGGER events_feed_delete AFTER DELETE ON events FOR EACH ROW
BEGIN
  DELETE FROM feed_items WHERE type IN ('event_added') AND item_id = OLD.id;
END;
CREATE TRIGGER meeting_items_feed_insert AFTER INSERT ON meeting_items FOR EACH ROW
BEGIN
  DELETE FROM feed_items WHERE type IN ('meeting_decision', 'meeting_topic') AND item_id = NEW.id;
  INSERT INTO feed_items (type, item_id, grp, at, dept, audience, owner_id) SELECT 'meeting_' || kind, id, 'family', created_at, department_id, NULL, NULL FROM meeting_items WHERE id = NEW.id AND created_at IS NOT NULL;
END;
CREATE TRIGGER meeting_items_feed_update AFTER UPDATE OF kind, created_at, department_id ON meeting_items FOR EACH ROW
BEGIN
  DELETE FROM feed_items WHERE type IN ('meeting_decision', 'meeting_topic') AND item_id = OLD.id;
  DELETE FROM feed_items WHERE type IN ('meeting_decision', 'meeting_topic') AND item_id = NEW.id;
  INSERT INTO feed_items (type, item_id, grp, at, dept, audience, owner_id) SELECT 'meeting_' || kind, id, 'family', created_at, department_id, NULL, NULL FROM meeting_items WHERE id = NEW.id AND created_at IS NOT NULL;
END;
CREATE TRIGGER meeting_items_feed_delete AFTER DELETE ON meeting_items FOR EACH ROW
BEGIN
  DELETE FROM feed_items WHERE type IN ('meeting_decision', 'meeting_topic') AND item_id = OLD.id;
END;
CREATE TRIGGER requests_feed_insert AFTER INSERT ON requests FOR EACH ROW
BEGIN
  DELETE FROM feed_items WHERE type IN ('request_added', 'request_decided') AND item_id = NEW.id;
  INSERT INTO feed_items (type, item_id, grp, at, dept, audience, owner_id) SELECT 'request_added', id, 'family', created_at, department_id, NULL, requester_id FROM requests WHERE id = NEW.id AND created_at IS NOT NULL;
  INSERT INTO feed_items (type, item_id, grp, at, dept, audience, owner_id) SELECT 'request_decided', id, 'family', decided_at, department_id, NULL, requester_id FROM requests WHERE id = NEW.id AND decided_at IS NOT NULL AND (status IN ('approved', 'rejected'));
END;
CREATE TRIGGER requests_feed_update AFTER UPDATE OF created_at, decided_at, status, department_id, requester_id ON requests FOR EACH ROW
BEGIN
  DELETE FROM feed_items WHERE type IN ('request_added', 'request_decided') AND item_id = OLD.id;
  DELETE FROM feed_items WHERE type IN ('request_added', 'request_decided') AND item_id = NEW.id;
  INSERT INTO feed_items (type, item_id, grp, at, dept, audience, owner_id) SELECT 'request_added', id, 'family', created_at, department_id, NULL, requester_id FROM requests WHERE id = NEW.id AND created_at IS NOT NULL;
  INSERT INTO feed_items (type, item_id, grp, at, dept, audience, owner_id) SELECT 'request_decided', id, 'family', decided_at, department_id, NULL, requester_id FROM requests WHERE id = NEW.id AND decided_at IS NOT NULL AND (status IN ('approved', 'rejected'));
END;
CREATE TRIGGER requests_feed_delete AFTER DELETE ON requests FOR EACH ROW
BEGIN
  DELETE FROM feed_items WHERE type IN ('request_added', 'request_decided') AND item_id = OLD.id;
END;
CREATE TRIGGER rules_feed_insert AFTER INSERT ON rules FOR EACH ROW
BEGIN
  DELETE FROM feed_items WHERE type IN ('rule_added') AND item_id = NEW.id;
  INSERT INTO feed_items (type, item_id, grp, at, dept, audience, owner_id) SELECT 'rule_added', id, 'family', created_at, department_id, NULL, NULL FROM rules WHERE id = NEW.id AND created_at IS NOT NULL;
END;
CREATE TRIGGER rules_feed_update AFTER UPDATE OF created_at, department_id ON rules FOR EACH ROW
BEGIN
  DELETE FROM feed_items WHERE type IN ('rule_added') AND item_id = OLD.id;
  DELETE FROM feed_items WHERE type IN ('rule_added') AND item_id = NEW.id;
  INSERT INTO feed_items (type, item_id, grp, at, dept, audience, owner_id) SELECT 'rule_added', id, 'family', created_at, department_id, NULL, NULL FROM rules WHERE id = NEW.id AND created_at IS NOT NULL;
END;
CREATE TRIGGER rules_feed_delete AFTER DELETE ON rules FOR EACH ROW
BEGIN
  DELETE FROM feed_items WHERE type IN ('rule_added') AND item_id = OLD.id;
END;
CREATE TRIGGER medical_visits_feed_insert AFTER INSERT ON medical_visits FOR EACH ROW
BEGIN
  DELETE FROM feed_items WHERE type IN ('visit_logged') AND item_id = NEW.id;
  INSERT INTO feed_items (type, item_id, grp, at, dept, audience, owner_id) SELECT 'visit_logged', id, 'records', created_at, 'health', NULL, NULL FROM medical_visits WHERE id = NEW.id AND created_at IS NOT NULL;
END;
CREATE TRIGGER medical_visits_feed_update AFTER UPDATE OF created_at ON medical_visits FOR EACH ROW
BEGIN
  DELETE FROM feed_items WHERE type IN ('visit_logged') AND item_id = OLD.id;
  DELETE FROM feed_items WHERE type IN ('visit_logged') AND item_id = NEW.id;
  INSERT INTO feed_items (type, item_id, grp, at, dept, audience, owner_id) SELECT 'visit_logged', id, 'records', created_at, 'health', NULL, NULL FROM medical_visits WHERE id = NEW.id AND created_at IS NOT NULL;
END;
CREATE TRIGGER medical_visits_feed_delete AFTER DELETE ON medical_visits FOR EACH ROW
BEGIN
  DELETE FROM feed_items WHERE type IN ('visit_logged') AND item_id = OLD.id;
END;
CREATE TRIGGER growth_records_feed_insert AFTER INSERT ON growth_records FOR EACH ROW
BEGIN
  DELETE FROM feed_items WHERE type IN ('growth_logged') AND item_id = NEW.id;
  INSERT INTO feed_items (type, item_id, grp, at, dept, audience, owner_id) SELECT 'growth_logged', id, 'records', created_at, 'health', NULL, NULL FROM growth_records WHERE id = NEW.id AND created_at IS NOT NULL;
END;
CREATE TRIGGER growth_records_feed_update AFTER UPDATE OF created_at ON growth_records FOR EACH ROW
BEGIN
  DELETE FROM feed_items WHERE type IN ('growth_logged') AND item_id = OLD.id;
  DELETE FROM feed_items WHERE type IN ('growth_logged') AND item_id = NEW.id;
  INSERT INTO feed_items (type, item_id, grp, at, dept, audience, owner_id) SELECT 'growth_logged', id, 'records', created_at, 'health', NULL, NULL FROM growth_records WHERE id = NEW.id AND created_at IS NOT NULL;
END;
CREATE TRIGGER growth_records_feed_delete AFTER DELETE ON growth_records FOR EACH ROW
BEGIN
  DELETE FROM feed_items WHERE type IN ('growth_logged') AND item_id = OLD.id;
END;
CREATE TRIGGER gifts_feed_insert AFTER INSERT ON gifts FOR EACH ROW
BEGIN
  DELETE FROM feed_items WHERE type IN ('gift_logged') AND item_id = NEW.id;
  INSERT INTO feed_items (type, item_id, grp, at, dept, audience, owner_id) SELECT 'gift_logged', id, 'records', created_at, 'relations', 'parents', NULL FROM gifts WHERE id = NEW.id AND created_at IS NOT NULL;
END;
CREATE TRIGGER gifts_feed_update AFTER UPDATE OF created_at ON gifts FOR EACH ROW
BEGIN
  DELETE FROM feed_items WHERE type IN ('gift_logged') AND item_id = OLD.id;
  DELETE FROM feed_items WHERE type IN ('gift_logged') AND item_id = NEW.id;
  INSERT INTO feed_items (type, item_id, grp, at, dept, audience, owner_id) SELECT 'gift_logged', id, 'records', created_at, 'relations', 'parents', NULL FROM gifts WHERE id = NEW.id AND created_at IS NOT NULL;
END;
CREATE TRIGGER gifts_feed_delete AFTER DELETE ON gifts FOR EACH ROW
BEGIN
  DELETE FROM feed_items WHERE type IN ('gift_logged') AND item_id = OLD.id;
END;
CREATE TRIGGER baby_logs_feed_insert AFTER INSERT ON baby_logs FOR EACH ROW WHEN NEW.kind = 'milestone'
BEGIN
  DELETE FROM feed_items WHERE type IN ('baby_milestone') AND item_id = NEW.id;
  INSERT INTO feed_items (type, item_id, grp, at, dept, audience, owner_id) SELECT 'baby_milestone', id, 'records', created_at, 'health', NULL, NULL FROM baby_logs WHERE id = NEW.id AND created_at IS NOT NULL AND (kind = 'milestone');
END;
CREATE TRIGGER baby_logs_feed_update AFTER UPDATE OF kind, created_at ON baby_logs FOR EACH ROW WHEN OLD.kind = 'milestone' OR NEW.kind = 'milestone'
BEGIN
  DELETE FROM feed_items WHERE type IN ('baby_milestone') AND item_id = OLD.id;
  DELETE FROM feed_items WHERE type IN ('baby_milestone') AND item_id = NEW.id;
  INSERT INTO feed_items (type, item_id, grp, at, dept, audience, owner_id) SELECT 'baby_milestone', id, 'records', created_at, 'health', NULL, NULL FROM baby_logs WHERE id = NEW.id AND created_at IS NOT NULL AND (kind = 'milestone');
END;
CREATE TRIGGER baby_logs_feed_delete AFTER DELETE ON baby_logs FOR EACH ROW WHEN OLD.kind = 'milestone'
BEGIN
  DELETE FROM feed_items WHERE type IN ('baby_milestone') AND item_id = OLD.id;
END;
CREATE TRIGGER baby_diary_feed_insert AFTER INSERT ON baby_diary FOR EACH ROW
BEGIN
  DELETE FROM feed_items WHERE type IN ('baby_diary') AND item_id = NEW.member_id * 100000 + cast(replace(NEW.day, '-', '') AS INTEGER) % 100000;
  INSERT INTO feed_items (type, item_id, grp, at, dept, audience, owner_id) SELECT 'baby_diary', member_id * 100000 + cast(replace(day, '-', '') AS INTEGER) % 100000, 'records', updated_at, 'health', NULL, NULL FROM baby_diary WHERE member_id = NEW.member_id AND day = NEW.day AND updated_at IS NOT NULL AND (body IS NOT NULL OR photo_id IS NOT NULL);
END;
CREATE TRIGGER baby_diary_feed_update AFTER UPDATE OF body, photo_id, updated_at ON baby_diary FOR EACH ROW
BEGIN
  DELETE FROM feed_items WHERE type IN ('baby_diary') AND item_id = OLD.member_id * 100000 + cast(replace(OLD.day, '-', '') AS INTEGER) % 100000;
  DELETE FROM feed_items WHERE type IN ('baby_diary') AND item_id = NEW.member_id * 100000 + cast(replace(NEW.day, '-', '') AS INTEGER) % 100000;
  INSERT INTO feed_items (type, item_id, grp, at, dept, audience, owner_id) SELECT 'baby_diary', member_id * 100000 + cast(replace(day, '-', '') AS INTEGER) % 100000, 'records', updated_at, 'health', NULL, NULL FROM baby_diary WHERE member_id = NEW.member_id AND day = NEW.day AND updated_at IS NOT NULL AND (body IS NOT NULL OR photo_id IS NOT NULL);
END;
CREATE TRIGGER baby_diary_feed_delete AFTER DELETE ON baby_diary FOR EACH ROW
BEGIN
  DELETE FROM feed_items WHERE type IN ('baby_diary') AND item_id = OLD.member_id * 100000 + cast(replace(OLD.day, '-', '') AS INTEGER) % 100000;
END;
CREATE TRIGGER minutes_feed_insert AFTER INSERT ON minutes FOR EACH ROW
BEGIN
  DELETE FROM feed_items WHERE type IN ('minutes_added') AND item_id = NEW.id;
  INSERT INTO feed_items (type, item_id, grp, at, dept, audience, owner_id) SELECT 'minutes_added', id, 'records', created_at, 'management', NULL, NULL FROM minutes WHERE id = NEW.id AND created_at IS NOT NULL;
END;
CREATE TRIGGER minutes_feed_update AFTER UPDATE OF created_at ON minutes FOR EACH ROW
BEGIN
  DELETE FROM feed_items WHERE type IN ('minutes_added') AND item_id = OLD.id;
  DELETE FROM feed_items WHERE type IN ('minutes_added') AND item_id = NEW.id;
  INSERT INTO feed_items (type, item_id, grp, at, dept, audience, owner_id) SELECT 'minutes_added', id, 'records', created_at, 'management', NULL, NULL FROM minutes WHERE id = NEW.id AND created_at IS NOT NULL;
END;
CREATE TRIGGER minutes_feed_delete AFTER DELETE ON minutes FOR EACH ROW
BEGIN
  DELETE FROM feed_items WHERE type IN ('minutes_added') AND item_id = OLD.id;
END;
CREATE TRIGGER goals_feed_insert AFTER INSERT ON goals FOR EACH ROW
BEGIN
  DELETE FROM feed_items WHERE type IN ('goal_added') AND item_id = NEW.id;
  INSERT INTO feed_items (type, item_id, grp, at, dept, audience, owner_id) SELECT 'goal_added', id, 'records', created_at, coalesce(department_id, 'management'), NULL, NULL FROM goals WHERE id = NEW.id AND created_at IS NOT NULL;
END;
CREATE TRIGGER goals_feed_update AFTER UPDATE OF created_at, department_id ON goals FOR EACH ROW
BEGIN
  DELETE FROM feed_items WHERE type IN ('goal_added') AND item_id = OLD.id;
  DELETE FROM feed_items WHERE type IN ('goal_added') AND item_id = NEW.id;
  INSERT INTO feed_items (type, item_id, grp, at, dept, audience, owner_id) SELECT 'goal_added', id, 'records', created_at, coalesce(department_id, 'management'), NULL, NULL FROM goals WHERE id = NEW.id AND created_at IS NOT NULL;
END;
CREATE TRIGGER goals_feed_delete AFTER DELETE ON goals FOR EACH ROW
BEGIN
  DELETE FROM feed_items WHERE type IN ('goal_added') AND item_id = OLD.id;
END;
CREATE TRIGGER insights_feed_insert AFTER INSERT ON insights FOR EACH ROW
BEGIN
  DELETE FROM feed_items WHERE type IN ('insight_posted') AND item_id = NEW.id;
  INSERT INTO feed_items (type, item_id, grp, at, dept, audience, owner_id) SELECT 'insight_posted', id, 'insights', max(created_at, coalesce((SELECT max(c.created_at) FROM insight_comments c WHERE c.insight_id = insights.id), created_at)), department_id, audience, NULL FROM insights WHERE id = NEW.id AND max(created_at, coalesce((SELECT max(c.created_at) FROM insight_comments c WHERE c.insight_id = insights.id), created_at)) IS NOT NULL AND (status = 'active');
END;
CREATE TRIGGER insights_feed_update AFTER UPDATE OF status, created_at, department_id, audience ON insights FOR EACH ROW
BEGIN
  DELETE FROM feed_items WHERE type IN ('insight_posted') AND item_id = OLD.id;
  DELETE FROM feed_items WHERE type IN ('insight_posted') AND item_id = NEW.id;
  INSERT INTO feed_items (type, item_id, grp, at, dept, audience, owner_id) SELECT 'insight_posted', id, 'insights', max(created_at, coalesce((SELECT max(c.created_at) FROM insight_comments c WHERE c.insight_id = insights.id), created_at)), department_id, audience, NULL FROM insights WHERE id = NEW.id AND max(created_at, coalesce((SELECT max(c.created_at) FROM insight_comments c WHERE c.insight_id = insights.id), created_at)) IS NOT NULL AND (status = 'active');
END;
CREATE TRIGGER insights_feed_delete AFTER DELETE ON insights FOR EACH ROW
BEGIN
  DELETE FROM feed_items WHERE type IN ('insight_posted') AND item_id = OLD.id;
END;
CREATE TRIGGER mails_feed_insert AFTER INSERT ON mails FOR EACH ROW
BEGIN
  DELETE FROM feed_items WHERE type IN ('mail_received') AND item_id = NEW.id;
  INSERT INTO feed_items (type, item_id, grp, at, dept, audience, owner_id) SELECT 'mail_received', id, 'mail', received_at, department_id, NULL, NULL FROM mails WHERE id = NEW.id AND received_at IS NOT NULL;
END;
CREATE TRIGGER mails_feed_update AFTER UPDATE OF received_at, department_id ON mails FOR EACH ROW
BEGIN
  DELETE FROM feed_items WHERE type IN ('mail_received') AND item_id = OLD.id;
  DELETE FROM feed_items WHERE type IN ('mail_received') AND item_id = NEW.id;
  INSERT INTO feed_items (type, item_id, grp, at, dept, audience, owner_id) SELECT 'mail_received', id, 'mail', received_at, department_id, NULL, NULL FROM mails WHERE id = NEW.id AND received_at IS NOT NULL;
END;
CREATE TRIGGER mails_feed_delete AFTER DELETE ON mails FOR EACH ROW
BEGIN
  DELETE FROM feed_items WHERE type IN ('mail_received') AND item_id = OLD.id;
END;
CREATE TRIGGER documents_feed_insert AFTER INSERT ON documents FOR EACH ROW
BEGIN
  DELETE FROM feed_items WHERE type IN ('document_added') AND item_id = NEW.id;
  INSERT INTO feed_items (type, item_id, grp, at, dept, audience, owner_id) SELECT 'document_added', id, 'documents', created_at, department_id, NULL, NULL FROM documents WHERE id = NEW.id AND created_at IS NOT NULL;
END;
CREATE TRIGGER documents_feed_update AFTER UPDATE OF created_at, department_id ON documents FOR EACH ROW
BEGIN
  DELETE FROM feed_items WHERE type IN ('document_added') AND item_id = OLD.id;
  DELETE FROM feed_items WHERE type IN ('document_added') AND item_id = NEW.id;
  INSERT INTO feed_items (type, item_id, grp, at, dept, audience, owner_id) SELECT 'document_added', id, 'documents', created_at, department_id, NULL, NULL FROM documents WHERE id = NEW.id AND created_at IS NOT NULL;
END;
CREATE TRIGGER documents_feed_delete AFTER DELETE ON documents FOR EACH ROW
BEGIN
  DELETE FROM feed_items WHERE type IN ('document_added') AND item_id = OLD.id;
END;
CREATE TRIGGER albums_feed_insert AFTER INSERT ON albums FOR EACH ROW
BEGIN
  DELETE FROM feed_items WHERE type IN ('album_created') AND item_id = NEW.id;
  INSERT INTO feed_items (type, item_id, grp, at, dept, audience, owner_id) SELECT 'album_created', id, 'album', created_at, department_id, NULL, NULL FROM albums WHERE id = NEW.id AND created_at IS NOT NULL;
END;
CREATE TRIGGER albums_feed_update AFTER UPDATE OF created_at, department_id ON albums FOR EACH ROW
BEGIN
  DELETE FROM feed_items WHERE type IN ('album_created') AND item_id = OLD.id;
  DELETE FROM feed_items WHERE type IN ('album_created') AND item_id = NEW.id;
  INSERT INTO feed_items (type, item_id, grp, at, dept, audience, owner_id) SELECT 'album_created', id, 'album', created_at, department_id, NULL, NULL FROM albums WHERE id = NEW.id AND created_at IS NOT NULL;
END;
CREATE TRIGGER albums_feed_delete AFTER DELETE ON albums FOR EACH ROW
BEGIN
  DELETE FROM feed_items WHERE type IN ('album_created') AND item_id = OLD.id;
END;
CREATE TRIGGER insight_comments_feed_insert AFTER INSERT ON insight_comments FOR EACH ROW
BEGIN
  DELETE FROM feed_items WHERE type = 'insight_posted' AND item_id = NEW.insight_id;
  INSERT INTO feed_items (type, item_id, grp, at, dept, audience, owner_id) SELECT 'insight_posted', id, 'insights', max(created_at, coalesce((SELECT max(c.created_at) FROM insight_comments c WHERE c.insight_id = insights.id), created_at)), department_id, audience, NULL FROM insights WHERE id = NEW.insight_id AND max(created_at, coalesce((SELECT max(c.created_at) FROM insight_comments c WHERE c.insight_id = insights.id), created_at)) IS NOT NULL AND (status = 'active');
END;
CREATE TRIGGER insight_comments_feed_update AFTER UPDATE OF insight_id, created_at ON insight_comments FOR EACH ROW
BEGIN
  DELETE FROM feed_items WHERE type = 'insight_posted' AND item_id = OLD.insight_id;
  INSERT INTO feed_items (type, item_id, grp, at, dept, audience, owner_id) SELECT 'insight_posted', id, 'insights', max(created_at, coalesce((SELECT max(c.created_at) FROM insight_comments c WHERE c.insight_id = insights.id), created_at)), department_id, audience, NULL FROM insights WHERE id = OLD.insight_id AND max(created_at, coalesce((SELECT max(c.created_at) FROM insight_comments c WHERE c.insight_id = insights.id), created_at)) IS NOT NULL AND (status = 'active');
  DELETE FROM feed_items WHERE type = 'insight_posted' AND item_id = NEW.insight_id;
  INSERT INTO feed_items (type, item_id, grp, at, dept, audience, owner_id) SELECT 'insight_posted', id, 'insights', max(created_at, coalesce((SELECT max(c.created_at) FROM insight_comments c WHERE c.insight_id = insights.id), created_at)), department_id, audience, NULL FROM insights WHERE id = NEW.insight_id AND max(created_at, coalesce((SELECT max(c.created_at) FROM insight_comments c WHERE c.insight_id = insights.id), created_at)) IS NOT NULL AND (status = 'active');
END;
CREATE TRIGGER insight_comments_feed_delete AFTER DELETE ON insight_comments FOR EACH ROW
BEGIN
  DELETE FROM feed_items WHERE type = 'insight_posted' AND item_id = OLD.insight_id;
  INSERT INTO feed_items (type, item_id, grp, at, dept, audience, owner_id) SELECT 'insight_posted', id, 'insights', max(created_at, coalesce((SELECT max(c.created_at) FROM insight_comments c WHERE c.insight_id = insights.id), created_at)), department_id, audience, NULL FROM insights WHERE id = OLD.insight_id AND max(created_at, coalesce((SELECT max(c.created_at) FROM insight_comments c WHERE c.insight_id = insights.id), created_at)) IS NOT NULL AND (status = 'active');
END;
CREATE TRIGGER photos_feed_insert AFTER INSERT ON photos FOR EACH ROW
BEGIN
  DELETE FROM feed_items WHERE type = 'photos_added' AND item_id IN (SELECT id FROM photos WHERE album_id = NEW.album_id AND uploaded_by IS NEW.uploaded_by AND created_at >= substr(NEW.created_at, 1, 16) AND created_at < substr(NEW.created_at, 1, 16) || ':60' UNION ALL SELECT NEW.id);
  INSERT INTO feed_items (type, item_id, grp, at, dept, audience, owner_id) SELECT 'photos_added', max(p.id), 'album', min(p.created_at), a.department_id, NULL, NULL FROM photos p CROSS JOIN albums a ON a.id = p.album_id WHERE p.status = 'ready' AND p.album_id = NEW.album_id AND p.uploaded_by IS NEW.uploaded_by AND p.created_at >= substr(NEW.created_at, 1, 16) AND p.created_at < substr(NEW.created_at, 1, 16) || ':60' GROUP BY p.album_id, p.uploaded_by, substr(p.created_at, 1, 16);
END;
CREATE TRIGGER photos_feed_update AFTER UPDATE OF album_id, uploaded_by, created_at, status ON photos FOR EACH ROW
BEGIN
  DELETE FROM feed_items WHERE type = 'photos_added' AND item_id IN (SELECT id FROM photos WHERE album_id = OLD.album_id AND uploaded_by IS OLD.uploaded_by AND created_at >= substr(OLD.created_at, 1, 16) AND created_at < substr(OLD.created_at, 1, 16) || ':60' UNION ALL SELECT OLD.id);
  DELETE FROM feed_items WHERE type = 'photos_added' AND item_id IN (SELECT id FROM photos WHERE album_id = NEW.album_id AND uploaded_by IS NEW.uploaded_by AND created_at >= substr(NEW.created_at, 1, 16) AND created_at < substr(NEW.created_at, 1, 16) || ':60' UNION ALL SELECT NEW.id);
  INSERT INTO feed_items (type, item_id, grp, at, dept, audience, owner_id) SELECT 'photos_added', max(p.id), 'album', min(p.created_at), a.department_id, NULL, NULL FROM photos p CROSS JOIN albums a ON a.id = p.album_id WHERE p.status = 'ready' AND p.album_id = OLD.album_id AND p.uploaded_by IS OLD.uploaded_by AND p.created_at >= substr(OLD.created_at, 1, 16) AND p.created_at < substr(OLD.created_at, 1, 16) || ':60' AND NOT (OLD.album_id IS NEW.album_id AND OLD.uploaded_by IS NEW.uploaded_by AND substr(OLD.created_at, 1, 16) IS substr(NEW.created_at, 1, 16)) GROUP BY p.album_id, p.uploaded_by, substr(p.created_at, 1, 16);
  INSERT INTO feed_items (type, item_id, grp, at, dept, audience, owner_id) SELECT 'photos_added', max(p.id), 'album', min(p.created_at), a.department_id, NULL, NULL FROM photos p CROSS JOIN albums a ON a.id = p.album_id WHERE p.status = 'ready' AND p.album_id = NEW.album_id AND p.uploaded_by IS NEW.uploaded_by AND p.created_at >= substr(NEW.created_at, 1, 16) AND p.created_at < substr(NEW.created_at, 1, 16) || ':60' GROUP BY p.album_id, p.uploaded_by, substr(p.created_at, 1, 16);
  DELETE FROM feed_items WHERE type = 'photo_liked' AND item_id >= OLD.id * 1000 AND item_id < OLD.id * 1000 + 1000;
  DELETE FROM feed_items WHERE type = 'photo_commented' AND item_id IN (SELECT id FROM photo_comments WHERE photo_id = OLD.id);
  INSERT INTO feed_items (type, item_id, grp, at, dept, audience, owner_id) SELECT 'photo_liked', l.photo_id * 1000 + l.member_id, 'album', l.created_at, a.department_id, NULL, NULL FROM photo_likes l CROSS JOIN photos p ON p.id = l.photo_id CROSS JOIN albums a ON a.id = p.album_id WHERE p.status = 'ready' AND l.photo_id = NEW.id;
  INSERT INTO feed_items (type, item_id, grp, at, dept, audience, owner_id) SELECT 'photo_commented', c.id, 'album', c.created_at, a.department_id, NULL, NULL FROM photo_comments c CROSS JOIN photos p ON p.id = c.photo_id CROSS JOIN albums a ON a.id = p.album_id WHERE p.status = 'ready' AND c.photo_id = NEW.id;
END;
CREATE TRIGGER photos_feed_delete AFTER DELETE ON photos FOR EACH ROW
BEGIN
  DELETE FROM feed_items WHERE type = 'photos_added' AND item_id IN (SELECT id FROM photos WHERE album_id = OLD.album_id AND uploaded_by IS OLD.uploaded_by AND created_at >= substr(OLD.created_at, 1, 16) AND created_at < substr(OLD.created_at, 1, 16) || ':60' UNION ALL SELECT OLD.id);
  INSERT INTO feed_items (type, item_id, grp, at, dept, audience, owner_id) SELECT 'photos_added', max(p.id), 'album', min(p.created_at), a.department_id, NULL, NULL FROM photos p CROSS JOIN albums a ON a.id = p.album_id WHERE p.status = 'ready' AND p.album_id = OLD.album_id AND p.uploaded_by IS OLD.uploaded_by AND p.created_at >= substr(OLD.created_at, 1, 16) AND p.created_at < substr(OLD.created_at, 1, 16) || ':60' GROUP BY p.album_id, p.uploaded_by, substr(p.created_at, 1, 16);
  DELETE FROM feed_items WHERE type = 'photo_liked' AND item_id >= OLD.id * 1000 AND item_id < OLD.id * 1000 + 1000;
END;
CREATE TRIGGER photo_likes_feed_insert AFTER INSERT ON photo_likes FOR EACH ROW
BEGIN
  DELETE FROM feed_items WHERE type = 'photo_liked' AND item_id = NEW.photo_id * 1000 + NEW.member_id;
  INSERT INTO feed_items (type, item_id, grp, at, dept, audience, owner_id) SELECT 'photo_liked', l.photo_id * 1000 + l.member_id, 'album', l.created_at, a.department_id, NULL, NULL FROM photo_likes l CROSS JOIN photos p ON p.id = l.photo_id CROSS JOIN albums a ON a.id = p.album_id WHERE p.status = 'ready' AND l.photo_id = NEW.photo_id AND l.member_id = NEW.member_id;
END;
CREATE TRIGGER photo_likes_feed_update AFTER UPDATE OF photo_id, member_id, created_at ON photo_likes FOR EACH ROW
BEGIN
  DELETE FROM feed_items WHERE type = 'photo_liked' AND item_id IN (OLD.photo_id * 1000 + OLD.member_id, NEW.photo_id * 1000 + NEW.member_id);
  INSERT INTO feed_items (type, item_id, grp, at, dept, audience, owner_id) SELECT 'photo_liked', l.photo_id * 1000 + l.member_id, 'album', l.created_at, a.department_id, NULL, NULL FROM photo_likes l CROSS JOIN photos p ON p.id = l.photo_id CROSS JOIN albums a ON a.id = p.album_id WHERE p.status = 'ready' AND l.photo_id = NEW.photo_id AND l.member_id = NEW.member_id;
END;
CREATE TRIGGER photo_likes_feed_delete AFTER DELETE ON photo_likes FOR EACH ROW
BEGIN
  DELETE FROM feed_items WHERE type = 'photo_liked' AND item_id = OLD.photo_id * 1000 + OLD.member_id;
END;
CREATE TRIGGER photo_comments_feed_insert AFTER INSERT ON photo_comments FOR EACH ROW
BEGIN
  DELETE FROM feed_items WHERE type = 'photo_commented' AND item_id = NEW.id;
  INSERT INTO feed_items (type, item_id, grp, at, dept, audience, owner_id) SELECT 'photo_commented', c.id, 'album', c.created_at, a.department_id, NULL, NULL FROM photo_comments c CROSS JOIN photos p ON p.id = c.photo_id CROSS JOIN albums a ON a.id = p.album_id WHERE p.status = 'ready' AND c.id = NEW.id;
END;
CREATE TRIGGER photo_comments_feed_update AFTER UPDATE OF photo_id, created_at ON photo_comments FOR EACH ROW
BEGIN
  DELETE FROM feed_items WHERE type = 'photo_commented' AND item_id IN (OLD.id, NEW.id);
  INSERT INTO feed_items (type, item_id, grp, at, dept, audience, owner_id) SELECT 'photo_commented', c.id, 'album', c.created_at, a.department_id, NULL, NULL FROM photo_comments c CROSS JOIN photos p ON p.id = c.photo_id CROSS JOIN albums a ON a.id = p.album_id WHERE p.status = 'ready' AND c.id = NEW.id;
END;
CREATE TRIGGER photo_comments_feed_delete AFTER DELETE ON photo_comments FOR EACH ROW
BEGIN
  DELETE FROM feed_items WHERE type = 'photo_commented' AND item_id = OLD.id;
END;
CREATE TRIGGER albums_feed_dept AFTER UPDATE OF department_id ON albums FOR EACH ROW
BEGIN
  UPDATE feed_items SET dept = NEW.department_id WHERE type = 'photos_added' AND item_id IN (SELECT id FROM photos WHERE album_id = NEW.id);
  UPDATE feed_items SET dept = NEW.department_id WHERE type = 'photo_liked' AND item_id IN (SELECT l.photo_id * 1000 + l.member_id FROM photos p CROSS JOIN photo_likes l ON l.photo_id = p.id WHERE p.album_id = NEW.id);
  UPDATE feed_items SET dept = NEW.department_id WHERE type = 'photo_commented' AND item_id IN (SELECT c.id FROM photos p CROSS JOIN photo_comments c ON c.photo_id = p.id WHERE p.album_id = NEW.id);
END;
INSERT INTO feed_items (type, item_id, grp, at, dept, audience, owner_id) SELECT 'task_added', id, 'tasks', created_at, department_id, NULL, NULL FROM tasks WHERE 1 AND created_at IS NOT NULL AND (recurrence_of IS NULL);
INSERT INTO feed_items (type, item_id, grp, at, dept, audience, owner_id) SELECT 'task_done', id, 'tasks', completed_at, department_id, NULL, NULL FROM tasks WHERE 1 AND completed_at IS NOT NULL AND (status = 'done');
INSERT INTO feed_items (type, item_id, grp, at, dept, audience, owner_id) SELECT 'event_added', id, 'events', created_at, department_id, NULL, NULL FROM events WHERE 1 AND created_at IS NOT NULL;
INSERT INTO feed_items (type, item_id, grp, at, dept, audience, owner_id) SELECT 'meeting_' || kind, id, 'family', created_at, department_id, NULL, NULL FROM meeting_items WHERE 1 AND created_at IS NOT NULL;
INSERT INTO feed_items (type, item_id, grp, at, dept, audience, owner_id) SELECT 'request_added', id, 'family', created_at, department_id, NULL, requester_id FROM requests WHERE 1 AND created_at IS NOT NULL;
INSERT INTO feed_items (type, item_id, grp, at, dept, audience, owner_id) SELECT 'request_decided', id, 'family', decided_at, department_id, NULL, requester_id FROM requests WHERE 1 AND decided_at IS NOT NULL AND (status IN ('approved', 'rejected'));
INSERT INTO feed_items (type, item_id, grp, at, dept, audience, owner_id) SELECT 'rule_added', id, 'family', created_at, department_id, NULL, NULL FROM rules WHERE 1 AND created_at IS NOT NULL;
INSERT INTO feed_items (type, item_id, grp, at, dept, audience, owner_id) SELECT 'visit_logged', id, 'records', created_at, 'health', NULL, NULL FROM medical_visits WHERE 1 AND created_at IS NOT NULL;
INSERT INTO feed_items (type, item_id, grp, at, dept, audience, owner_id) SELECT 'growth_logged', id, 'records', created_at, 'health', NULL, NULL FROM growth_records WHERE 1 AND created_at IS NOT NULL;
INSERT INTO feed_items (type, item_id, grp, at, dept, audience, owner_id) SELECT 'gift_logged', id, 'records', created_at, 'relations', 'parents', NULL FROM gifts WHERE 1 AND created_at IS NOT NULL;
INSERT INTO feed_items (type, item_id, grp, at, dept, audience, owner_id) SELECT 'baby_milestone', id, 'records', created_at, 'health', NULL, NULL FROM baby_logs WHERE 1 AND created_at IS NOT NULL AND (kind = 'milestone');
INSERT INTO feed_items (type, item_id, grp, at, dept, audience, owner_id) SELECT 'baby_diary', member_id * 100000 + cast(replace(day, '-', '') AS INTEGER) % 100000, 'records', updated_at, 'health', NULL, NULL FROM baby_diary WHERE 1 AND updated_at IS NOT NULL AND (body IS NOT NULL OR photo_id IS NOT NULL);
INSERT INTO feed_items (type, item_id, grp, at, dept, audience, owner_id) SELECT 'minutes_added', id, 'records', created_at, 'management', NULL, NULL FROM minutes WHERE 1 AND created_at IS NOT NULL;
INSERT INTO feed_items (type, item_id, grp, at, dept, audience, owner_id) SELECT 'goal_added', id, 'records', created_at, coalesce(department_id, 'management'), NULL, NULL FROM goals WHERE 1 AND created_at IS NOT NULL;
INSERT INTO feed_items (type, item_id, grp, at, dept, audience, owner_id) SELECT 'insight_posted', id, 'insights', max(created_at, coalesce((SELECT max(c.created_at) FROM insight_comments c WHERE c.insight_id = insights.id), created_at)), department_id, audience, NULL FROM insights WHERE 1 AND max(created_at, coalesce((SELECT max(c.created_at) FROM insight_comments c WHERE c.insight_id = insights.id), created_at)) IS NOT NULL AND (status = 'active');
INSERT INTO feed_items (type, item_id, grp, at, dept, audience, owner_id) SELECT 'mail_received', id, 'mail', received_at, department_id, NULL, NULL FROM mails WHERE 1 AND received_at IS NOT NULL;
INSERT INTO feed_items (type, item_id, grp, at, dept, audience, owner_id) SELECT 'document_added', id, 'documents', created_at, department_id, NULL, NULL FROM documents WHERE 1 AND created_at IS NOT NULL;
INSERT INTO feed_items (type, item_id, grp, at, dept, audience, owner_id) SELECT 'album_created', id, 'album', created_at, department_id, NULL, NULL FROM albums WHERE 1 AND created_at IS NOT NULL;
INSERT INTO feed_items (type, item_id, grp, at, dept, audience, owner_id) SELECT 'photos_added', max(p.id), 'album', min(p.created_at), a.department_id, NULL, NULL FROM photos p CROSS JOIN albums a ON a.id = p.album_id WHERE p.status = 'ready' GROUP BY p.album_id, p.uploaded_by, substr(p.created_at, 1, 16);
INSERT INTO feed_items (type, item_id, grp, at, dept, audience, owner_id) SELECT 'photo_liked', l.photo_id * 1000 + l.member_id, 'album', l.created_at, a.department_id, NULL, NULL FROM photo_likes l CROSS JOIN photos p ON p.id = l.photo_id CROSS JOIN albums a ON a.id = p.album_id WHERE p.status = 'ready';
INSERT INTO feed_items (type, item_id, grp, at, dept, audience, owner_id) SELECT 'photo_commented', c.id, 'album', c.created_at, a.department_id, NULL, NULL FROM photo_comments c CROSS JOIN photos p ON p.id = c.photo_id CROSS JOIN albums a ON a.id = p.album_id WHERE p.status = 'ready';
PRAGMA optimize;
