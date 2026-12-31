// The tables and SQL functions the browser may reach through /api. The database still
// checks grants and row-level security on every request.
export default {
  name: 'Quarter Alley',
  tables: ['profiles', 'purchases'],
  functions: ['admin_exists', 'get_wallet_details', 'spend_token', 'grant_tokens', 'submit_score', 'top_scores', 'send_message'],
}
