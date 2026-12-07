import { connect } from 'mqtt';

const topics = [
   'home/light/state',
   'home/fan/state',
   'home/door/state',
   'home/sensors/temperature',
   'home/sensors/humidity',
   'home/sensors/motion',
];

export const mqttClient = connect(
   process.env.MQTT_BROKER_URL || 'mqtt://127.0.0.1:1883',
   {
      username: process.env.MQTT_USERNAME || undefined,
      password: process.env.MQTT_PASSWORD || undefined,
      reconnectPeriod: 2000,
      resubscribe: false,
   },
);

mqttClient.on('connect', () => {
   console.log('MQTT connected');

   mqttClient.subscribe(topics, (error) => {
      if (error) {
         console.error('MQTT subscription failed:', error.message);
         return;
      }

      console.log(`MQTT subscribed to ${topics.join(', ')}`);
   });
});

mqttClient.on('error', (error) => {
   console.error('MQTT error:', error.message);
});

mqttClient.on('offline', () => {
   console.log('MQTT offline');
});

mqttClient.on('reconnect', () => {
   console.log('MQTT reconnecting');
});

mqttClient.on('message', (topic, payload) => {
   console.log(`MQTT ${topic}: ${payload.toString()}`);
});
