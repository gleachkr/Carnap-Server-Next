-- What a platform calls itself in the token Carnap signs to ask it for access
-- to grades: the `aud` claim, which LTI leaves to the platform. Null is the
-- usual answer, its access token URL; Brightspace gives a separate value.
ALTER TABLE `lti_platforms` ADD `token_audience` text;
