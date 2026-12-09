import { devices, mqttClient } from '@/config/mqtt.js';
import { AppError } from '@/utils/appError.js';

type DeviceCommand = {
   action: string;
   expectedState: string;
   requestedAt: Date;
   published: boolean;
   matched: boolean;
};

type DeviceState = {
   lastReportedState: string | null;
   lastUpdatedAt: Date | null;
   lastCommand: DeviceCommand | null;
};

const confirmationTimeoutMs = 5000;
const publishTimeoutMs = 5000;
const deviceStates = devices.map((device): typeof device & DeviceState => ({
   ...device,
   lastReportedState: null,
   lastUpdatedAt: null,
   lastCommand: null,
}));

const findDevice = (deviceId: string) => {
   const device = deviceStates.find(({ id }) => id === deviceId);
   if (!device) {
      throw new AppError('Device not found', 404);
   }
   return device;
};

const getCommandStatus = (command: DeviceCommand) => {
   if (command.published) {
      if (command.matched) {
         return 'confirmed';
      }
      if (Date.now() - command.requestedAt.getTime() >= confirmationTimeoutMs) {
         return 'timeout';
      }
   }
   return 'pending_device_confirmation';
};

const formatDeviceState = (device: (typeof deviceStates)[number]) => {
   const { id, lastReportedState, lastUpdatedAt, lastCommand } = device;
   return {
      id,
      lastReportedState,
      lastUpdatedAt,
      lastCommand: lastCommand && {
         action: lastCommand.action,
         expectedState: lastCommand.expectedState,
         requestedAt: lastCommand.requestedAt,
         status: getCommandStatus(lastCommand),
      },
   };
};

export const getDeviceStates = () => deviceStates.map(formatDeviceState);

export const getDeviceState = (deviceId: string) =>
   formatDeviceState(findDevice(deviceId));

export const recordDeviceState = (
   topic: string,
   state: string,
   retained: boolean,
) => {
   const device = deviceStates.find(({ stateTopic }) => stateTopic === topic);
   if (!device?.commands.some(({ expectedState }) => expectedState === state)) {
      return;
   }

   const receivedAt = new Date();
   device.lastReportedState = state;
   device.lastUpdatedAt = receivedAt;

   const command = device.lastCommand;
   if (
      !retained &&
      command?.expectedState === state &&
      receivedAt.getTime() - command.requestedAt.getTime() <
         confirmationTimeoutMs
   ) {
      command.matched = true;
   }
};

export const publishDeviceCommand = async (
   deviceId: string,
   action: string,
) => {
   const device = findDevice(deviceId);
   const command = device.commands.find((command) => command.action === action);
   if (!command) {
      const actions = device.commands.map(({ action }) => action).join(' or ');
      throw new AppError(`Action must be ${actions}`, 400);
   }

   if (
      device.lastCommand &&
      getCommandStatus(device.lastCommand) === 'pending_device_confirmation'
   ) {
      throw new AppError('Device already has a pending command', 409);
   }

   if (!mqttClient.connected) {
      throw new AppError('MQTT broker is disconnected', 503);
   }

   // Start tracking before publishing so a fast reply can be recorded.
   const pendingCommand: DeviceCommand = {
      ...command,
      requestedAt: new Date(),
      published: false,
      matched: false,
   };
   device.lastCommand = pendingCommand;

   let publishTimer: NodeJS.Timeout | undefined;
   try {
      const publishTimeout = new Promise<never>((_, reject) => {
         publishTimer = setTimeout(() => {
            reject(new Error('MQTT publish timed out'));
         }, publishTimeoutMs);
      });
      await Promise.race([
         mqttClient.publishAsync(device.commandTopic, action, { qos: 0 }),
         publishTimeout,
      ]);
      pendingCommand.published = true;
   } catch (error) {
      device.lastCommand = null;
      console.error('MQTT publish failed:', error);
      throw new AppError('Failed to publish device command', 502);
   } finally {
      clearTimeout(publishTimer);
   }
};
