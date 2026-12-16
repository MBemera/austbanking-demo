"""Read only the five latest subject headers in a dedicated synthetic mailbox."""
import email
import email.policy
import imaplib
import json
import os
import ssl

with imaplib.IMAP4_SSL(os.environ["MAIL_HOST"], ssl_context=ssl.create_default_context(), timeout=10) as box:
    box.login(os.environ["MAIL_USER"], os.environ["MAIL_PASSWORD"])
    status, data = box.select("INBOX", readonly=True)
    if status != "OK":
        raise RuntimeError("Cannot open demo inbox")
    count = int(data[0])
    headers = []
    for i in range(count, max(0, count - 5), -1):
        status, data = box.fetch(str(i), "(BODY.PEEK[HEADER.FIELDS (SUBJECT DATE)]<0.4096>)")
        if status != "OK":
            raise RuntimeError("Cannot read message header")
        item = email.message_from_bytes(data[0][1], policy=email.policy.default)
        headers.append(str(item.get("subject", "(no subject)"))[:200])
    print(json.dumps(headers))
