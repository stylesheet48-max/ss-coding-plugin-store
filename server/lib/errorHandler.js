function errorHandler(err, _req, res, next) {
  if (res.headersSent) return next(err);
  if (err && err.message === 'Unexpected end of form') {
    res.status(400).send({ error: 'Upload was interrupted. Please try again.' });
    return;
  }
  if (err && (err.code === 'ENOENT' || err.statusCode === 404 || err.status === 404)) {
    res.status(404).send({ error: 'Requested file or resource was not found.' });
    return;
  }
  console.error('Unhandled error:', err);
  res.status(500).send({ error: 'Internal server error' });
}

module.exports = errorHandler;
