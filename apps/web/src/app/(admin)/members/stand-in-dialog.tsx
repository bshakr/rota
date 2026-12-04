"use client";

import * as React from "react";
import { CalendarIcon } from "lucide-react";

import type { ApiErrorBody } from "@/lib/api/errors";
import { toastApiError } from "@/lib/api/toast";
import type { StandInStartParams, StandInStartResponse } from "@/lib/api/types";
import { Button } from "@/components/ui/button";
import { Calendar } from "@/components/ui/calendar";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import {
  Field,
  FieldDescription,
  FieldError,
  FieldGroup,
  FieldLabel,
} from "@/components/ui/field";
import { Input } from "@/components/ui/input";
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { formatLongDate, TIME_ZONE } from "@/lib/date";
import { addCivilDays } from "@/lib/group-dates";
import { nameList } from "@/lib/format";

import { dayStringToDisplayDate, displayDateToDayString } from "../rotas/rota-logic";
import { startStandInAction } from "./actions";
import type { MemberRow } from "./data";
import { countLabel, formatDay, OutcomeRow, RotaList } from "./remove-member-dialog";

const NEW_PERSON = "new";

type FieldErrors = { name?: string; phone?: string; who?: string };

/** Rails sends ActiveModel fragments ("is not a valid phone number"); prefix the field. */
function fieldErrorsFrom(error: ApiErrorBody): FieldErrors | null {
  const name = error.fields?.name?.[0];
  const phone = error.fields?.phone_e164?.[0];
  if (!name && !phone) return null;
  return {
    name: name ? `Name ${name}` : undefined,
    phone: phone ? `Phone number ${phone}` : undefined,
  };
}

export function StandInDialog({
  member,
  candidates,
  today,
  onClose,
}: {
  member: MemberRow;
  /** Housemates who could stand in: active and in no stand-in already. */
  candidates: MemberRow[];
  /** The house's today, YYYY-MM-DD. */
  today: string;
  onClose: () => void;
}) {
  const [who, setWho] = React.useState<string>(NEW_PERSON);
  const [name, setName] = React.useState("");
  const [phone, setPhone] = React.useState("");
  const [startsOn, setStartsOn] = React.useState(() => addCivilDays(today, 1));
  const [errors, setErrors] = React.useState<FieldErrors>({});
  const [pending, setPending] = React.useState(false);
  const [outcome, setOutcome] = React.useState<StandInStartResponse | null>(null);

  function params(): StandInStartParams | null {
    if (who !== NEW_PERSON) return { stand_in_member_id: Number(who), starts_on: startsOn };
    const next: FieldErrors = {};
    if (!name.trim()) next.name = "Enter a name.";
    if (!phone.trim()) next.phone = "Enter a phone number.";
    setErrors(next);
    if (next.name || next.phone) return null;
    return { stand_in_member: { name: name.trim(), phone_e164: phone.trim() }, starts_on: startsOn };
  }

  async function submit(event: React.FormEvent) {
    event.preventDefault();
    const body = params();
    if (!body) return;

    setPending(true);
    try {
      const result = await startStandInAction(member.id, body);
      if (result.ok) {
        setOutcome(result.data);
        return;
      }
      const fieldErrors = fieldErrorsFrom(result.error);
      if (fieldErrors) setErrors(fieldErrors);
      else toastApiError(result.error, "Couldn't set up the stand-in.");
    } catch (error) {
      toastApiError(error, "Couldn't set up the stand-in.");
    } finally {
      setPending(false);
    }
  }

  return (
    <Dialog
      open
      onOpenChange={(next) => {
        if (!next && !pending) onClose();
      }}
    >
      <DialogContent showCloseButton={outcome !== null}>
        {outcome ? (
          <StandInStarted outcome={outcome} onClose={onClose} />
        ) : (
          <>
            <DialogHeader>
              <DialogTitle>Set up a stand-in for {member.name}</DialogTitle>
              <DialogDescription>
                Someone else does {member.name}&apos;s turns and gets the reminders until you end
                it. {member.name} keeps their place in every rota.
              </DialogDescription>
            </DialogHeader>

            <form onSubmit={submit} noValidate>
              <FieldGroup>
                <Field>
                  <FieldLabel htmlFor="stand-in-who">Who&apos;s standing in?</FieldLabel>
                  <Select value={who} onValueChange={setWho}>
                    <SelectTrigger id="stand-in-who" className="w-full">
                      <SelectValue />
                    </SelectTrigger>
                    <SelectContent>
                      <SelectItem value={NEW_PERSON}>Someone new</SelectItem>
                      {candidates.map((candidate) => (
                        <SelectItem key={candidate.id} value={String(candidate.id)}>
                          {candidate.name}
                        </SelectItem>
                      ))}
                    </SelectContent>
                  </Select>
                </Field>

                {who === NEW_PERSON && (
                  <>
                    <Field data-invalid={Boolean(errors.name)}>
                      <FieldLabel htmlFor="stand-in-name">Name</FieldLabel>
                      <Input
                        id="stand-in-name"
                        autoComplete="off"
                        value={name}
                        onChange={(e) => setName(e.target.value)}
                        aria-invalid={Boolean(errors.name)}
                      />
                      <FieldError errors={[errors.name ? { message: errors.name } : undefined]} />
                    </Field>

                    <Field data-invalid={Boolean(errors.phone)}>
                      <FieldLabel htmlFor="stand-in-phone">Phone number</FieldLabel>
                      <Input
                        id="stand-in-phone"
                        type="tel"
                        inputMode="tel"
                        autoComplete="off"
                        placeholder="07700 900123"
                        value={phone}
                        onChange={(e) => setPhone(e.target.value)}
                        aria-invalid={Boolean(errors.phone)}
                      />
                      <FieldDescription>We text them their link once it&apos;s set up.</FieldDescription>
                      <FieldError errors={[errors.phone ? { message: errors.phone } : undefined]} />
                    </Field>
                  </>
                )}

                <Field>
                  <FieldLabel htmlFor="stand-in-starts-on">From</FieldLabel>
                  <Popover>
                    <PopoverTrigger asChild>
                      <Button
                        id="stand-in-starts-on"
                        type="button"
                        variant="outline"
                        data-icon="inline-start"
                        className="w-full justify-start font-normal"
                      >
                        <CalendarIcon />
                        {formatLongDate(dayStringToDisplayDate(startsOn))}
                      </Button>
                    </PopoverTrigger>
                    <PopoverContent align="start" className="w-auto p-0">
                      <Calendar
                        mode="single"
                        timeZone={TIME_ZONE}
                        selected={dayStringToDisplayDate(startsOn)}
                        defaultMonth={dayStringToDisplayDate(startsOn)}
                        disabled={{ before: dayStringToDisplayDate(today) }}
                        onSelect={(date) => date && setStartsOn(displayDateToDayString(date))}
                      />
                    </PopoverContent>
                  </Popover>
                  <FieldDescription>
                    There&apos;s no end date. You end it from {member.name}&apos;s row when
                    they&apos;re back.
                  </FieldDescription>
                </Field>

                {member.turnsToday.length > 0 && (
                  <p className="text-muted-foreground text-sm">
                    {member.name} has {nameList(member.turnsToday)} today. That turn stays with{" "}
                    {member.name}.
                  </p>
                )}
              </FieldGroup>

              <DialogFooter className="mt-6">
                <Button type="button" variant="secondary" onClick={onClose} disabled={pending}>
                  Cancel
                </Button>
                <Button type="submit" loading={pending}>
                  Set up stand-in
                </Button>
              </DialogFooter>
            </form>
          </>
        )}
      </DialogContent>
    </Dialog>
  );
}

function StandInStarted({
  outcome,
  onClose,
}: {
  outcome: StandInStartResponse;
  onClose: () => void;
}) {
  const sam = outcome.stand_in_member.name;
  const raph = outcome.absent_member.name;
  const reverted = outcome.reverted_covers;

  return (
    <>
      <DialogHeader>
        <DialogTitle>
          {sam} is standing in for {raph}
        </DialogTitle>
        <DialogDescription>
          From {formatDay(outcome.stand_in.starts_on)}.{" "}
          {outcome.stand_in_member.contactable
            ? `We've texted ${sam} their link.`
            : `${sam} can't get texts, so share their link from their row.`}
        </DialogDescription>
      </DialogHeader>

      <div className="flex max-h-[50vh] flex-col gap-5 overflow-y-auto text-sm">
        {reverted.length > 0 ? (
          <section>
            <h3 className="mb-1 font-medium">
              {countLabel(reverted.length, "cover handed back", "covers handed back")}
            </h3>
            <p className="text-muted-foreground mb-2">
              {raph} had agreed to cover these. They go back to whoever&apos;s turn it is.
            </p>
            <RotaList>
              {reverted.map((cover) => (
                <OutcomeRow
                  key={cover.shift_id}
                  title={cover.rota_name}
                  detail={`${formatDay(cover.due_on)} · back to ${cover.reverts_to_member_name}`}
                />
              ))}
            </RotaList>
          </section>
        ) : (
          <p className="text-muted-foreground">No covers needed handing back.</p>
        )}
      </div>

      <DialogFooter className="mt-2">
        <Button onClick={onClose}>Done</Button>
      </DialogFooter>
    </>
  );
}
