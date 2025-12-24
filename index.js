// importing packages
const express = require('express');
const app = express();
const mqttData = require('./routes/mqttData');
// statci content
app.use(express.static('public'))
// middlewares
app.use(express.json());
// adding routes
app.use('/data', mqttData);
// port
const port = process.env.PORT || 6600;
app.listen(port, () => console.log(`Listening on Port: ${port}`));