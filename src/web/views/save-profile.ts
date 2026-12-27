import type { ProfileUpdateInput, UserProfile } from '../../domain/types.ts';
import { ApiError, api } from '../api.ts';
import type { GoalFields } from './goal-fields.ts';

/** Saves a profile form, putting any rejected values' messages next to their fields. */
export async function saveProfile(
  input: ProfileUpdateInput,
  fields: GoalFields,
): Promise<UserProfile> {
  try {
    const { profile } = await api.saveProfile(input);
    fields.discardEdits();
    return profile;
  } catch (error) {
    if (error instanceof ApiError) {
      fields.showServerErrors(error.fieldErrors);
    }
    throw error;
  }
}
