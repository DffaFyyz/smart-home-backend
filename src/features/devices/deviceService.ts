import { devices, mqttClient } from '@/config/mqtt.js';
import { AppError } from '@/utils/appError.js';

type DeviceCommand = {
   action: string;
   expectedState: string;
   requestedAt: Date;
   published: boolean;
   matched: boolean;
   deadlineTimer?: NodeJS.Timeout;
};

type DeviceState = {
   lastReportedState: string | null;
   lastUpdatedAt: Date | null;
   lastCommand: DeviceCommand | null;
};

const commandTimeoutMs = 5000;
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
      if (Date.now() - command.requestedAt.getTime() >= commandTimeoutMs) {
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

type DeviceReport = ReturnType<typeof formatDeviceState>;
let onDeviceUpdate: ((report: DeviceReport) => void) | undefined;

export const setDeviceUpdateListener = (listener?: typeof onDeviceUpdate) => {
   onDeviceUpdate = listener;
};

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
   const reportChanged =
      device.lastReportedState !== state ||
      device.lastUpdatedAt?.getTime() !== receivedAt.getTime();
   device.lastReportedState = state;
   device.lastUpdatedAt = receivedAt;

   const command = device.lastCommand;
   const previousStatus = command && getCommandStatus(command);
   if (
      !retained &&
      command?.expectedState === state &&
      receivedAt.getTime() - command.requestedAt.getTime() < commandTimeoutMs
   ) {
      command.matched = true;
      if (command.published) clearTimeout(command.deadlineTimer);
   }
   const commandChanged = command && getCommandStatus(command) !== previousStatus;
   if (reportChanged || commandChanged) {
      onDeviceUpdate?.(formatDeviceState(device));
   }
};

export const publishDeviceCommand = async (
   deviceId: string,
   action: string,
   source: 'dashboard' | 'voice',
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
   onDeviceUpdate?.(formatDeviceState(device));

   try {
      const publishTimeout = new Promise<never>((_, reject) => {
         // One deadline bounds the publish and the wait for the device reply.
         const deadline = pendingCommand.requestedAt.getTime() + commandTimeoutMs;
         const onDeadline = () => {
            if (device.lastCommand !== pendingCommand) return;
            if (!pendingCommand.published) {
               reject(new Error('MQTT publish timed out'));
               return;
            }
            const remaining = deadline - Date.now();
            if (remaining > 0) {
               pendingCommand.deadlineTimer = setTimeout(
                  onDeadline,
                  remaining,
               ).unref();
               return;
            }
            onDeviceUpdate?.(formatDeviceState(device));
         };
         pendingCommand.deadlineTimer = setTimeout(
            onDeadline,
            commandTimeoutMs,
         ).unref();
      });
      await Promise.race([
         mqttClient.publishAsync(device.commandTopic, action, { qos: 0 }),
         publishTimeout,
      ]);
      pendingCommand.published = true;
   } catch (error) {
      clearTimeout(pendingCommand.deadlineTimer);
      device.lastCommand = null;
      onDeviceUpdate?.(formatDeviceState(device));
      console.error('MQTT publish failed:', error);
      throw new AppError('Failed to publish device command', 502);
   }

   // A live reply can arrive before the publish promise resolves.
   if (getCommandStatus(pendingCommand) !== 'pending_device_confirmation') {
      clearTimeout(pendingCommand.deadlineTimer);
      onDeviceUpdate?.(formatDeviceState(device));
   }

   return {
      device: deviceId,
      action,
      source,
      status: 'pending_device_confirmation' as const,
   };
};
