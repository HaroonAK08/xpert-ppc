// Env must be valid before src/config/env.ts is imported by anything under test.
process.env.NODE_ENV = 'test';
process.env.MONGODB_URI ??= 'mongodb://127.0.0.1:27017/xpertppc_leads_test';
process.env.JWT_SECRET ??= 'test-jwt-secret-value-at-least-32-characters-long';
process.env.UNSUBSCRIBE_SECRET ??= 'test-unsubscribe-secret-at-least-32-characters';
