import { z } from 'zod'

const email = z
  .string()
  .trim()
  .toLowerCase()
  .pipe(z.email('Please provide a valid email address'))

const password = z
  .string()
  .min(8, 'Password must be at least 8 characters')
  .regex(/[a-z]/, 'Password must contain a lowercase letter')
  .regex(/[A-Z]/, 'Password must contain an uppercase letter')
  .regex(/[0-9]/, 'Password must contain a number')
  .refine(value => Buffer.byteLength(value, 'utf8') <= 72, 'Password must fit in 72 UTF-8 bytes')

const verificationCode = z.string().trim().regex(/^\d{6}$/, 'Verification code must be 6 digits')

export const registerSchema = z.strictObject({
  fullName: z.string().trim().min(2, 'Full name must be at least 2 characters').max(200).regex(/^[^<>\p{Cc}]+$/u, 'Enter a plain text name'),
  email,
  password,
  phone: z
    .string()
    .trim()
    .regex(/^01[0125][0-9]{8}$/, 'Please provide a valid Egyptian phone number')
    .optional(),
})

export const loginSchema = z.strictObject({
  email,
  password: z.string().min(1, 'Password is required'),
})

export const verifyEmailSchema = z.strictObject({
  email,
  code: verificationCode,
})

export const forgotPasswordSchema = z.strictObject({ email })

export const resetPasswordSchema = z.strictObject({
  email,
  code: verificationCode,
  newPassword: password,
})

// Profile edit. phone can be '' to remove it.
export const updateProfileSchema = z.strictObject({
  fullName: z.string().trim().min(2, 'Full name must be at least 2 characters').max(200).regex(/^[^<>\p{Cc}]+$/u, 'Enter a plain text name'),
  phone: z.string().trim().regex(/^(01[0125][0-9]{8})?$/, 'Please provide a valid Egyptian phone number').optional(),
})

export const changePasswordSchema = z.strictObject({
  currentPassword: z.string().min(1, 'Current password is required'),
  newPassword: password, // same strength rules as sign-up
})

export const requestEmailChangeSchema = z.strictObject({ newEmail: email })

export const verifyEmailChangeSchema = z.strictObject({
  code: verificationCode,
})

export const updatePreferencesSchema = z.strictObject({
  marketingOptIn: z.boolean({ error: 'marketingOptIn must be true or false' }),
})

// The user types their email to confirm, like the page asks
export const requestDeletionSchema = z.strictObject({ confirmEmail: email })
