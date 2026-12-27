/**
 * Env for booting the whole API against the test database. Imported before the
 * app: some modules read the environment when they load.
 */
process.env.DATABASE_URL = process.env.DB_TEST_DATABASE_URL;
process.env.AUTH0_DOMAIN = "matrix.auth0.test";
process.env.AUTH0_AUDIENCE = "https://matrix-api.test";
process.env.AUTH0_NATIVE_CLIENT_ID = "matrix-native-client";
process.env.AUTH0_ADMIN_CLIENT_ID = "matrix-dashboard-client";
process.env.AUTH0_MANAGEMENT_CLIENT_ID = "matrix-mgmt-client";
process.env.AUTH0_MANAGEMENT_CLIENT_SECRET = "matrix-mgmt-secret";
process.env.AWS_REGION = "us-east-1";
process.env.AWS_S3_BUCKET = "matrix-bucket";
process.env.AWS_ACCESS_KEY_ID = "matrix-access-key";
process.env.AWS_SECRET_ACCESS_KEY = "matrix-secret-key";
process.env.RATE_LIMIT_ENABLED = "false";
process.env.NOTIFICATIONS_SENDER_ENABLED = "false";
process.env.LOG_LEVEL = "silent";
