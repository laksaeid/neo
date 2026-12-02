"use client";

import { ShieldIcon } from "lucide-react";
import { useRouter } from "next/navigation";
import React, { useState } from "react";
import { toast } from "sonner";
import { useLanguage } from "@/components/language-provider";
import { Button } from "@/components/ui/button";
import {
  Card,
  CardContent,
  CardDescription,
  CardFooter,
  CardHeader,
  CardTitle,
} from "@/components/ui/card";
import { Field, FieldGroup, FieldLabel } from "@/components/ui/field";
import { Input } from "@/components/ui/input";
import { Spinner } from "@/components/ui/spinner";
import { ToggleGroup, ToggleGroupItem } from "@/components/ui/toggle-group";
import { useAdminLoginMutation } from "@/hooks/use-admin-queries";

export default function LoginPage() {
  const router = useRouter();
  const { locale, setLocale, t } = useLanguage();
  const [username, setUsername] = useState("");
  const [password, setPassword] = useState("");
  const loginMut = useAdminLoginMutation();

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    try {
      await loginMut.mutateAsync({ username, password });
      router.replace("/admin");
    } catch (err) {
      toast.error(err instanceof Error ? err.message : "Login failed");
    }
  };

  return (
    <div className="flex min-h-screen flex-col items-center justify-center bg-background p-4">
      <div className="mb-4 flex w-full max-w-md justify-end">
        <ToggleGroup
          type="single"
          variant="outline"
          size="sm"
          spacing={0}
          value={locale}
          onValueChange={(val) => {
            if (val === "fa" || val === "en") setLocale(val);
          }}
        >
          <ToggleGroupItem value="fa">FA</ToggleGroupItem>
          <ToggleGroupItem value="en">EN</ToggleGroupItem>
        </ToggleGroup>
      </div>

      <Card className="w-full max-w-md">
        <CardHeader className="text-center">
          <div className="mx-auto mb-2 flex size-12 items-center justify-center rounded-xl bg-primary text-primary-foreground shadow">
            <ShieldIcon className="size-6" />
          </div>
          <CardTitle className="text-xl">{t.login.title}</CardTitle>
          <CardDescription>{t.login.subtitle}</CardDescription>
        </CardHeader>

        <form onSubmit={(e) => void handleSubmit(e)}>
          <CardContent>
            <FieldGroup>
              <Field>
                <FieldLabel htmlFor="admin-user">{t.login.username}</FieldLabel>
                <Input
                  id="admin-user"
                  autoComplete="username"
                  value={username}
                  onChange={(e) => setUsername(e.target.value)}
                  required
                />
              </Field>
              <Field>
                <FieldLabel htmlFor="admin-pass">{t.login.password}</FieldLabel>
                <Input
                  id="admin-pass"
                  type="password"
                  autoComplete="current-password"
                  value={password}
                  onChange={(e) => setPassword(e.target.value)}
                  required
                />
              </Field>
            </FieldGroup>
          </CardContent>
          <CardFooter className="pt-4">
            <Button
              type="submit"
              className="w-full"
              disabled={loginMut.isPending}
            >
              {loginMut.isPending && <Spinner data-icon="inline-start" />}
              {loginMut.isPending ? t.login.signingIn : t.login.submit}
            </Button>
          </CardFooter>
        </form>
      </Card>
    </div>
  );
}
