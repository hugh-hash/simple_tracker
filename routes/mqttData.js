// importing packages
const express = require('express');
const mqtt = require('mqtt');

const router = express.Router();

// Global variables to maintain MQTT client connection
let globalMqttClient = null;
let globalBrokerUrl = null;
let globalTopic = null;
let lastMqttData = null;

// POST endpoint to subscribe and receive data from MQTT
router.post(`/`, (httpReq, httpRes) => {
    const targetURL = httpReq.body.targetURL;
    
    // Validate MQTT URL format
    if (!targetURL || (!targetURL.startsWith('mqtt://') && !targetURL.startsWith('mqtts://'))) {
        return httpRes.status(400).json({ error: 'Invalid MQTT URL. Must start with mqtt:// or mqtts://' });
    }
    
    // Extract broker URL and topic from the target URL
    // Expected format: mqtt[s]://host[:port][/topic]
    // Find the end of the authority part (after host and port)
    const parsedUrl = new URL(targetURL);
    const brokerUrl = `${parsedUrl.protocol}//${parsedUrl.hostname}${parsedUrl.port ? ':' + parsedUrl.port : ''}`;
    const topic = parsedUrl.pathname && parsedUrl.pathname.length > 1 ? parsedUrl.pathname.substring(1) : 'nrf91/gps'; // remove leading slash

    // Check if we already have an active connection to the same broker and topic
    if (globalMqttClient && globalBrokerUrl === brokerUrl && globalTopic === topic && globalMqttClient.connected) {
        // Already connected to the same broker and topic, just send the last known data
        if (lastMqttData) {
            return httpRes.status(200).json(lastMqttData);
        } else {
            return httpRes.status(200).json({ message: 'MQTT connection established, waiting for data...' });
        }
    }

    // If we have a connection to a different broker/topic, disconnect first
    if (globalMqttClient && globalMqttClient.connected) {
        globalMqttClient.end();
    }

    // Connect to MQTT broker
    console.log(`Connecting to MQTT broker: ${brokerUrl}`);
    console.log(`Subscribing to topic: ${topic}`);
    
    // Adding options for the MQTT connection
    const options = {
        connectTimeout: 10000, // 10 seconds timeout
        // Add other options as needed
    };
    
    globalMqttClient = mqtt.connect(brokerUrl, options);
    globalBrokerUrl = brokerUrl;
    globalTopic = topic;

    // Store httpRes in a closure so it can be accessed in the connect handler
    const connectStartTime = Date.now();
    
    globalMqttClient.on('connect', () => {
        console.log(`Connected to MQTT broker: ${brokerUrl}`);
        // Check if client still exists before trying to subscribe
        if (globalMqttClient) {
            globalMqttClient.subscribe(topic, (err) => {
                if (err) {
                    console.error(`Failed to subscribe to topic: ${topic}`, err);
                    if (globalMqttClient && globalMqttClient.connected) {
                        globalMqttClient.end();
                    }
                    return httpRes.status(500).json({ error: 'Failed to subscribe to MQTT topic: ' + err.message });
                }
                console.log(`Subscribed to topic: ${topic}`);
                
                // Send success response after successful connection and subscription
                if (lastMqttData) {
                    return httpRes.status(200).json(lastMqttData);
                } else {
                    return httpRes.status(200).json({ message: 'MQTT connection established, waiting for data...' });
                }
            });
        }
    });

    globalMqttClient.on('message', (receivedTopic, message) => {
        // Check if we are still connected and the received topic matches our subscribed topic
        if (!globalMqttClient || !globalMqttClient.connected || !(receivedTopic === topic || receivedTopic.startsWith(topic + '/'))) {
            return;
        }
        try {
            let parsedData;
            let validData = false;
            
            // Try to parse as JSON first
            try {
                parsedData = JSON.parse(message.toString());
                // Check if it's a valid GPS data object
                validData = validateData(parsedData);
                
                if (validData) {
                    lastMqttData = {
                        latlng: Array.isArray(parsedData.latlng) ? parsedData.latlng : parsedData.latlng.split(','),
                        acc: parsedData.acc,
                        time: parsedData.time,
                    };
                }
            } catch (e) {
                // If JSON parsing fails, try the original format (newline separated)
                const dataRaw = message.toString().split("\n");
                validData = validateData(dataRaw);

                if (validData) {
                    lastMqttData = {
                        latlng: dataRaw[0].split(","),
                        acc: Number(dataRaw[1].split(" ")[0]),
                        time: dataRaw[2],
                    };
                }
            }

            if (validData) {
                console.log('Received valid data:', lastMqttData);
                
                // Update lastMqttData but don't disconnect
                // The connection will be kept alive for continuous data receiving
            } else {
                console.warn('Invalid data received from MQTT topic:', receivedTopic, 'Data:', message.toString());
            }
        } catch (e) {
            console.error('Error processing MQTT message:', e);
        }
    });

    globalMqttClient.on('error', (err) => {
        console.error('MQTT client error:', err);
        // Check if error is related to connection
        if (err.code === 'ECONNREFUSED') {
            console.log(`MQTT connection refused - Server may be down or unreachable: ${err.message}`);
        } else if (err.code === 'ENOTFOUND') {
            console.log(`MQTT host not found - Check your server address: ${err.message}`);
        } else if (err.code === 'ECONNRESET') {
            console.log(`MQTT connection was reset - Network issue or server problem: ${err.message}`);
        } else if (err.code === 'ETIMEDOUT') {
            console.log(`MQTT connection timeout - Server took too long to respond: ${err.message}`);
        }
        
        if (globalMqttClient && globalMqttClient.connected) {
            globalMqttClient.end();
        }
    });
    
    globalMqttClient.on('close', () => {
        console.log('MQTT connection closed');
        // Reset global variables when connection is closed
        globalMqttClient = null;
        globalBrokerUrl = null;
        globalTopic = null;
    });
    
    globalMqttClient.on('offline', () => {
        console.log('MQTT client is offline');
    });
    
    globalMqttClient.on('end', () => {
        console.log('MQTT client has disconnected');
        // Reset global variables when connection ends
        globalMqttClient = null;
        globalBrokerUrl = null;
        globalTopic = null;
    });
});

// POST endpoint to publish data to MQTT
router.post('/publish', (httpReq, httpRes) => {
    const { targetURL, topic, data } = httpReq.body;
    
    // Validate required fields
    if (!targetURL || !topic || !data) {
        return httpRes.status(400).json({ error: 'Missing required fields: targetURL, topic, or data' });
    }
    
    // Validate MQTT URL format
    if (!targetURL.startsWith('mqtt://') && !targetURL.startsWith('mqtts://')) {
        return httpRes.status(400).json({ error: 'Invalid MQTT URL. Must start with mqtt:// or mqtts://' });
    }
    
    // Format data as expected (lat,lng\nacc m\ntimestamp)
    let formattedData;
    if (typeof data === 'string') {
        formattedData = data;
    } else if (typeof data === 'object') {
        const latlng = `${data.latlng[0]},${data.latlng[1]}`;
        const acc = `${data.acc} m`;
        const time = data.time || new Date().toISOString().replace('T', ' ').substring(0, 19);
        formattedData = `${latlng}\n${acc}\n${time}`;
    } else {
        return httpRes.status(400).json({ error: 'Invalid data format. Expected string or object with latlng, acc, and time' });
    }
    
    // Extract broker URL from the target URL (without the topic part)
    const parsedUrl = new URL(targetURL);
    const brokerUrl = `${parsedUrl.protocol}//${parsedUrl.hostname}${parsedUrl.port ? ':' + parsedUrl.port : ''}`;
    
    console.log(`Publishing data to ${brokerUrl}/${topic}: ${formattedData}`);
    
    // Create a temporary client to publish the message
    const publisher = mqtt.connect(brokerUrl);
    
    publisher.on('connect', () => {
        publisher.publish(topic, formattedData, { qos: 0 }, (err) => {
            if (err) {
                console.error('Failed to publish message:', err);
                publisher.end();
                return httpRes.status(500).json({ error: 'Failed to publish message: ' + err.message });
            }
            
            console.log(`Successfully published to topic: ${topic}`);
            publisher.end();
            httpRes.status(200).json({ message: 'Data published successfully', topic, data: formattedData });
        });
    });
    
    publisher.on('error', (err) => {
        console.error('MQTT publisher error:', err);
        publisher.end();
        httpRes.status(500).json({ error: 'MQTT publisher error: ' + err.message });
    });
});

// GET endpoint to retrieve the latest MQTT data
router.get('/', (httpReq, httpRes) => {
    if (lastMqttData) {
        httpRes.status(200).json(lastMqttData);
    } else {
        httpRes.status(204).json({ message: 'No data received yet' });
    }
});

// POST endpoint to disconnect from MQTT
router.post('/disconnect', (httpReq, httpRes) => {
    if (globalMqttClient && globalMqttClient.connected) {
        globalMqttClient.end();
        globalMqttClient = null;
        globalBrokerUrl = null;
        globalTopic = null;
        console.log('MQTT client disconnected');
    }
    httpRes.status(200).json({ message: 'MQTT client disconnected' });
});


function validateData(data) {
    // valid data should look like this:
    // [ '59.923513,10.668951', '29.5 m', '2022-10-11 17:06:332' ]    
    // OR for JSON format: { latlng: ["59.923513", "10.668951"], acc: 29.5, time: "2022-10-11 17:06:332" }

    // If data is an array (newline-separated format)
    if (Array.isArray(data) && data.length === 3) {
        let latlngRegex = /[-]?([0-9]*[.])?[0-9]+,[-]?([0-9]*[.])?[0-9]+/ig;
        let accuracyRegex = /([0-9]*[.])?[0-9]+ m/;
        let date = new Date(data[2]);

        return latlngRegex.test(data[0]) &&
               accuracyRegex.test(data[1]) &&
               date.toString() !== 'Invalid Date';
    }
    
    // If data is an object (JSON format)
    if (typeof data === 'object' && data.latlng && data.acc !== undefined && data.time) {
        let latlngRegex = /[-]?([0-9]*[.])?[0-9]+,[-]?([0-9]*[.])?[0-9]+/ig;
        let date = new Date(data.time);
        
        // Check if latlng is an array with 2 elements (lat and lng)
        const latlngStr = Array.isArray(data.latlng) ? data.latlng.join(',') : data.latlng;
        
        return latlngRegex.test(latlngStr) &&
               typeof data.acc === 'number' &&
               date.toString() !== 'Invalid Date';
    }
    
    return false;
}

module.exports = router;