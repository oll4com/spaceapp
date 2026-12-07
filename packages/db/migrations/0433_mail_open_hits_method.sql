-- GET or HEAD of each tracked open or click (operator nous_msg:4de4dd34, 4/12): a HEAD is a mail scanner checking a link, never a reader. Class A like 0357.
ALTER TABLE mail_open_hits ADD COLUMN IF NOT EXISTS method text;
