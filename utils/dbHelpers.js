const { Op } = require('sequelize');
const sequelize = require('../config/database');

/**
 * MySQL's default collation is case-insensitive, PostgreSQL's LIKE is not.
 * Use this operator for user-facing search filters so behaviour matches on
 * both MySQL/XAMPP and Neon/PostgreSQL.
 */
function likeOperator() {
  return sequelize.getDialect() === 'postgres' ? Op.iLike : Op.like;
}

module.exports = { likeOperator };
