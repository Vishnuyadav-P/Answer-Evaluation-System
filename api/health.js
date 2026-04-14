/**
 * GET /api/health — Health check endpoint.
 */
module.exports = async function handler(req, res) {
  res.setHeader('Access-Control-Allow-Origin', '*');
  res.status(200).json({
    status: 'ok',
    service: 'Automated Subjective Answer Evaluation System',
    timestamp: new Date().toISOString(),
  });
};
