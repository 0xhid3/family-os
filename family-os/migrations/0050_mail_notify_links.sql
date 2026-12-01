-- メールの通知を押したら、そのメールが開くように(これまでは一覧の #/mail)。届いている通知も合わせる。dedupe_key は mail:<メールの id>
UPDATE notifications SET url = '#/mail/' || substr(dedupe_key, 6)
WHERE kind = 'mail' AND url = '#/mail' AND dedupe_key GLOB 'mail:[0-9]*';
