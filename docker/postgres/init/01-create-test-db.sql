-- Separate database for api integration tests: tests truncate tables, so they must never
-- touch the dev database you are looking at in the browser.
CREATE DATABASE fintech_test OWNER fintech;
