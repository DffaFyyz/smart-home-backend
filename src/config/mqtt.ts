import { connect } from 'mqtt';

export const devices = [
   {
      id: 'light',
      commandTopic: 'home/light/set',
      stateTopic: 'home/light/state',
      commands: [
         { action: 'ON', expectedState: 'ON' },
         { action: 'OFF', expectedState: 'OFF' },
      ],
   },
   {
      id: 'fan',
      commandTopic: 'home/fan/set',
      stateTopic: 'home/fan/state',
      commands: [
         { action: 'ON', expectedState: 'ON' },
         { action: 'OFF', expectedState: 'OFF' },
      ],
   },
   {
      id: 'door',
      commandTopic: 'home/door/set',
      stateTopic: 'home/door/state',
      commands: [
         { action: 'OPEN', expectedState: 'OPEN' },
         { action: 'CLOSE', expectedState: 'CLOSED' },
      ],
   },
];

export const sensorTopics = {
   temperature: 'home/sensors/temperature',
   humidity: 'home/sensors/humidity',
   motion: 'home/sensors/motion',
};

const topics = [
   ...devices.map((device) => device.stateTopic),
   ...Object.values(sensorTopics),
];

export const mqttClient = connect(
   process.env.MQTT_BROKER_URL || 'mqtt://127.0.0.1:1883',
   {
      username: process.env.MQTT_USERNAME || undefined,
      password: process.env.MQTT_PASSWORD || undefined,
      protocolVersion: 5,
      reconnectPeriod: 2000,
      reconnectOnConnackError: true,
      resubscribe: false,
      queueQoSZero: false,
   },
);

mqttClient.on('connect', () => {
   console.log('MQTT connected');

   // Keep the retained flag when the broker forwards a live publication.
   mqttClient.subscribe(topics, { qos: 0, rap: true }, (error) => {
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
