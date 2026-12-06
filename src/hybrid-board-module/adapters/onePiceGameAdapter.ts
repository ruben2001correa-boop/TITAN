import type { BoardProfileConfig, ExecutionMode } from '../core/boardTypes.ts';

export interface OnePiceBoardAdapterState {
  profileName: BoardProfileConfig['profileName'];
  preferredMode: ExecutionMode;
  maxSceneAgents: number;
  lowPowerEffects: boolean;
}

export function createOnePiceBoardAdapter(profile: BoardProfileConfig): OnePiceBoardAdapterState {
  const isIntegrated = !profile.hasDiscreteGpu;
  return {
    profileName: profile.profileName,
    preferredMode: profile.allowRemoteOffload ? 'lan' : 'local',
    maxSceneAgents: isIntegrated ? 2 : 4,
    lowPowerEffects: isIntegrated,
  };
}
