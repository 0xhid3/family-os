-- これまでのタスクの通知は行き先が「タスクの一覧」だけで、完了したタスクは開けなかった。そのタスクを直接開く行き先に直す
UPDATE notifications SET url = '#/tasks/' || substr(dedupe_key, length('task_assigned:') + 1)
  WHERE kind = 'task_assigned' AND url = '#/tasks' AND dedupe_key LIKE 'task_assigned:%';
UPDATE notifications SET url = '#/tasks/' || (SELECT c.task_id FROM task_comments c WHERE c.id = CAST(substr(notifications.dedupe_key, length('task_comment:') + 1) AS INTEGER))
  WHERE kind = 'task_comment' AND url = '#/tasks' AND dedupe_key LIKE 'task_comment:%'
    AND EXISTS (SELECT 1 FROM task_comments c WHERE c.id = CAST(substr(notifications.dedupe_key, length('task_comment:') + 1) AS INTEGER));
UPDATE notifications SET url = '#/tasks/' || substr(dedupe_key, length('comment:task:') + 1, instr(substr(dedupe_key, length('comment:task:') + 1), ':') - 1)
  WHERE kind = 'comment' AND url = '#/tasks' AND dedupe_key LIKE 'comment:task:%:%';
