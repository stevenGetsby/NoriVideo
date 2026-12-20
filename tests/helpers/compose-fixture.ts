// Only the loopback database created by docker-compose.test.yml may opt in.
export function isComposeFixture(database: URL) {
  return process.env.BILLING_TEST_BOOTSTRAP === '1' && database.protocol === 'mysql:' &&
    database.hostname === '127.0.0.1' && database.port === '3307' && database.pathname === '/nori_test' &&
    !database.search && !database.hash
}
