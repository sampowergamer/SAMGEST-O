'use strict';
exports.handler=require('../../server/mercadopago.cjs').makeHandler('webhook');
