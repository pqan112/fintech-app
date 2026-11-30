/** Response of GET /api/health. Shared so web and api cannot drift apart. */
export interface HealthResponse {
  status: 'ok';
  service: 'api';
  /** ISO-8601 timestamp from the server clock */
  timestamp: string;
}
