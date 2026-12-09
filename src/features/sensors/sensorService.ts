import { sensorTopics } from '@/config/mqtt.js';

type SensorReading<T> = {
   value: T | null;
   lastUpdatedAt: Date | null;
};

const readings: {
   temperature: SensorReading<number>;
   humidity: SensorReading<number>;
   motion: SensorReading<'DETECTED' | 'CLEAR'>;
} = {
   temperature: { value: null, lastUpdatedAt: null },
   humidity: { value: null, lastUpdatedAt: null },
   motion: { value: null, lastUpdatedAt: null },
};

const decimal = /^[+-]?(?:\d+(?:\.\d*)?|\.\d+)(?:[eE][+-]?\d+)?$/;

export const getSensorReadings = () => readings;

const updateReading = <Sensor extends keyof typeof readings>(
   sensor: Sensor,
   reading: (typeof readings)[Sensor],
) => {
   const previous = readings[sensor];
   if (
      previous.value === reading.value &&
      previous.lastUpdatedAt?.getTime() === reading.lastUpdatedAt?.getTime()
   ) {
      return;
   }

   readings[sensor] = reading;
   return { sensor, reading };
};

export const recordSensorReading = (topic: string, payload: string) => {
   if (topic === sensorTopics.motion) {
      if (payload === 'DETECTED' || payload === 'CLEAR') {
         return updateReading('motion', {
            value: payload,
            lastUpdatedAt: new Date(),
         });
      }
      return;
   }

   if (topic !== sensorTopics.temperature && topic !== sensorTopics.humidity) {
      return;
   }

   const text = payload.trim();
   const value = Number(text);
   if (!decimal.test(text) || !Number.isFinite(value)) {
      return;
   }

   const sensor =
      topic === sensorTopics.temperature ? 'temperature' : 'humidity';
   if (sensor === 'humidity' && (value < 0 || value > 100)) {
      return;
   }

   return updateReading(sensor, { value, lastUpdatedAt: new Date() });
};
