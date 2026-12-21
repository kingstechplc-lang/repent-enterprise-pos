'use client';
// Repent Enterprise — password input with a visibility toggle (Task 65).
// One component everywhere a password is typed: sign-in, the setup wizard,
// the change-password gate, the account-menu dialog and the staff dialogs.
// Developed and Powered by KINGSTECH PLC.
import React, { useState } from 'react';
import { Input } from '@/components/ui/input';
import { Button } from '@/components/ui/button';
import { Eye, EyeOff } from 'lucide-react';
import { cn } from '@/lib/utils';

export function PasswordInput({
  id,
  value,
  onChange,
  placeholder,
  autoComplete,
  className,
  disabled,
  required,
  minLength,
  'aria-label': ariaLabel,
}: {
  id?: string;
  value: string;
  onChange: (e: React.ChangeEvent<HTMLInputElement>) => void;
  placeholder?: string;
  autoComplete?: string;
  className?: string;
  disabled?: boolean;
  required?: boolean;
  minLength?: number;
  'aria-label'?: string;
}) {
  const [show, setShow] = useState(false);
  return (
    <div className="relative">
      <Input
        id={id}
        type={show ? 'text' : 'password'}
        value={value}
        onChange={onChange}
        placeholder={placeholder ?? '••••••••'}
        autoComplete={autoComplete}
        disabled={disabled}
        required={required}
        minLength={minLength}
        aria-label={ariaLabel}
        className={cn('pr-10', className)}
      />
      <Button
        type="button"
        variant="ghost"
        size="icon"
        aria-label={show ? 'Hide password' : 'Show password'}
        aria-pressed={show}
        onClick={() => setShow((s) => !s)}
        className="absolute right-1 top-1/2 h-7 w-7 -translate-y-1/2 text-muted-foreground hover:text-foreground"
        tabIndex={-1}
      >
        {show ? <EyeOff className="h-4 w-4" /> : <Eye className="h-4 w-4" />}
      </Button>
    </div>
  );
}
