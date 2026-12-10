import React, { useState, useMemo, useRef } from "react";
import {
  ClipboardList, RefreshCw, Building2, Stethoscope, ChevronRight, ChevronDown, Info,
  ListChecks, FileWarning, Wand2, ScanText, Plus, AlertTriangle, FileText, FileSpreadsheet, Download, Star,
} from "lucide-react";

import { useClientMessage } from "./hooks/useClientMessage";
import { useVendorRequirements } from "./hooks/useVendorRequirements";
import { useCompatibilityReport, SUGGESTED_GROUP } from "./hooks/useCompatibilityReport";

import { LEVEL_STYLE, STATUS_STYLE_MAP, STATUS_ORDER } from "./constants/styles";
import { identifierNameOf } from "./utils/aliasMatching";
import { segmentTypeOf } from "./utils/hl7";
import { CPOE_REQUIREMENTS_LABEL } from "./data/defaultCpoeRequirements";
import { tmnpFeedBaseHints, tmnpSuggestOrderType, tmnpCancelInfo } from "./data/tmnpMessageRules";
import { friendlyNameFor, conceptOfVendor, identifierClientDisplay, identifierValueField } from "./data/rxFieldReference";
import { buildExportModel, buildDocx, buildXlsx, buildAdtExportModel, buildAdtDocx, adtReportFileName, saveReportFile, reportFileName, DOCX_MIME, XLSX_MIME } from "./utils/reportExport";

import { LevelBadge } from "./components/LevelBadge";
import { StatusBadge } from "./components/StatusBadge";
import { ReadinessGauge } from "./components/ReadinessGauge";
import { ClientRow } from "./components/ClientRow";
import { VendorRow } from "./components/VendorRow";
import { SearchableSelect } from "./components/SearchableSelect";
import { AddLineForm } from "./components/AddLineForm";
import { GroupSelect } from "./components/GroupSelect";
import { RouteSelect } from "./components/RouteSelect";
import { ValueFixList, MissingList, AppliedEdits } from "./components/TranslationExtras";
import { ErrorBoundary } from "./components/ErrorBoundary";
import { GROUP_ORDER, NA_VALUE, OTHER_VALUE, OMIT_VALUE, parseOptionValue } from "./data/identifierGroups";
import { ProgressStrip } from "./components/ProgressStrip";
import { MessageRulesCheck } from "./components/MessageRulesCheck";
import { FieldIdentifiersPanel } from "./components/FieldIdentifiersPanel";
import { LabelRows } from "./components/LabelRows";
import { TranslationForms } from "./components/TranslationForms";
import { MissingPrompts } from "./components/MissingPrompts";
import { EditLineForm } from "./components/EditLineForm";
import { FacilityQuestions, facilityAnswered } from "./components/FacilityQuestions";
import { QuestionRow } from "./components/QuestionRow";
import { messageTypeOf, messageKindOf, adtQuestionsFor, adtAnswersComplete, checkAdtMessage, adtResultToRules, SUPPORTED_EVENTS, ADT_REQUIREMENTS_LABEL, ADT_REQUIREMENT_LIST } from "./utils/adtCheck";
import { TIMELESS_LOGO, TIMELESS_LOGO_SIZE } from "./assets/timelessLogo";
import { PRIORITY_NOTES, TRANSLATION_NOTES } from "./data/translationNotes";

/**
 * Interface Readiness Checker
 * Copyright (c) 2026 TIMELESS MEDICAL SYSTEMS. All rights reserved.
 */
/** The hover text of a Current message tag: which field decided it and why. */
function lineTagTitle(m) {
  if (m.kind === "bad") return m.note;
  const others = (m.other || []).slice(0, 4).join(", ");
  if (m.kind === "map") {
    return m.identifier
      ? `${m.note} is not an identifier in the Timeless requirements - map it, or edit the line, below`
      : `${m.note}${(m.other || []).length > 1 ? ` (and ${m.other.length - 1} more)` : ""}: no Timeless requirement matches the fields on this line yet - map them, or edit the line, below`;
  }
  if (m.identifier) return `${m.note} is in the Timeless requirements (the type code, set ID and value on the line are part of it)`;
  return `${m.note}${(m.matched || []).length > 1 ? ` (+${m.matched.length - 1} more)` : ""} match${(m.matched || []).length > 1 ? "" : "es"} the Timeless requirements.${others ? ` Also on this line, not in the requirements (Timeless doesn't use them): ${others}.` : ""}`;
}

export default function InterfaceReadinessMapper() {
  const {
    ehr, clientEntries, hl7Text, setHl7Text, hl7Summary,
    handleParseHL7, updateClientEntry, removeClientEntry, addClientEntry, clearClientEntries,
  } = useClientMessage();

  const {
    vendor, setVendor, vendorEntries, setVendorEntries,
    updateVendorEntry, removeVendorEntry, addVendorEntry, resetVendorEntries,
    groupedVendor,
    rulesLabel, setRulesLabel, rulesDirty, rulesSaved, rulesStore, rulesStatus, saveCurrentRules, restoreBuiltIn,
  } = useVendorRequirements();
  const [editingLabel, setEditingLabel] = useState(false);           // the version name on the Timeless side is being renamed
  const [confirmRestore, setConfirmRestore] = useState(false);       // "Restore built-in" asks once before it forgets the saved rules

  const workflowLabel = "";
  const [facility, setFacility] = useState({});                  // the CPOE box's answers: the kind of order (orderType), and the facility / MRN answers (PID-2.1)
  const kind = messageKindOf(hl7Text);                           // CPOE box: "adt" | "cpoe" | "other" | "" - read from MSH-9, never chosen by hand
  // ---- the ADT box: its own message, its own questions, and a result that only shows once Validate is pressed
  const [adtText, setAdtText] = useState("");
  const [adtAnswers, setAdtAnswers] = useState({});
  const [adtShown, setAdtShown] = useState(null);                 // { text, key, result } for the message that was validated
  const [adtStatus, setAdtStatus] = useState(null);               // result of the last Word download
  const [cpoeValidatedFor, setCpoeValidatedFor] = useState(null); // the CPOE message text that Validate was pressed for
  const [scrollTick, setScrollTick] = useState(0);
  const resultsRef = useRef(null);       // the CPOE results, for scrolling to them after Validate
  const adtResultsRef = useRef(null);    // the ADT result
  const adtKind = messageKindOf(adtText);
  const adtType = useMemo(() => messageTypeOf(adtText), [adtText]);
  const adtEvent = adtType ? adtType.event : "";
  const adtQs = adtQuestionsFor(adtEvent, adtAnswers);
  const adtDone = adtAnswersComplete(adtEvent, adtAnswers);
  const adtFirstOpen = adtQs.findIndex(q => !(adtAnswers[q.id] === "yes" || adtAnswers[q.id] === "no"));
  const adtVisibleQs = adtFirstOpen < 0 ? adtQs : adtQs.slice(0, adtFirstOpen + 1);   // the questions come one after another
  const adtKey = JSON.stringify(adtQs.map(q => [q.id, adtAnswers[q.id] || ""]));
  const adtTextOk = adtText.trim() !== "" && (adtKind === "adt" || !adtType);   // no type at all is let through so the check can say "no MSH"
  const adtCurrent = adtShown && adtShown.text === adtText && adtShown.key === adtKey ? adtShown.result : null;
  const adtRules = useMemo(() => adtResultToRules(adtCurrent), [adtCurrent]);

  const [translateShown, setTranslateShown] = useState(false);   // the person pressed Translate (what the translation takes out of RXE-1.2 is only taken out then)
  const {
    showReport, setShowReport, activeStatuses, toggleStatus, setActiveStatuses,
    actionableUnmappedFields, decisionFields, disregardedFields, applyTranslation, transformedMessage, translationForms, report,
    edits, addLine, addFeedBase, feedBaseDefaultSeg, setGroup, correctValue, removeEdit, clearEdits, fieldInfoFor, routeVendorId, groupableFields,
    asSentReport, translatedReport, translationChanges, reportStage, setReportStage,
    missingRows, valueFixRows, addLineOptions, detailTargets, currentMessage,
    markNotApplicable, markNotApplicableMany, restoreNotApplicable, leaveOut, applyTypedIdentifier, applyTranslationOther, canRenameLine, editSegmentFor, editableLines, editClientLine,
    idPanelActive, clientIdentifierFields, identifierMap, groupMap, numMap, clientNumMap, setFieldNumber, setClientNumber, calorieFormat, setCalorieFormat, applyMilkDefault, setApplyMilkDefault,
    identifierOptionsFor, identifierSelectionFor, setFieldIdentifier, setFieldGroup, applySuggestedIdentifiers, messageRules, messageRulesAsSent,
    clientIdMap, clientGroupMap, clientSelectionFor, setClientIdentifier, setClientGroup, translationDiffersFromClient, restoreClientAnswer, resetTranslation,
  } = useCompatibilityReport({ clientEntries, vendorEntries, setVendorEntries, hl7Text, hl7Summary, workflowLabel, facility, translated: translateShown });

  const cancel = useMemo(() => tmnpCancelInfo(hl7Text), [hl7Text]);   // ORC-1.1 CA / DC / OD / OC / CM: a cancel message is not translated or checked
  // the two workflows each have a tab: ADT first. A link ending in #cpoe opens on the CPOE tab, and the tab is kept when the page is reloaded.
  const [tab, setTabRaw] = useState(() => { try { return window.location.hash === "#cpoe" ? "cpoe" : "adt"; } catch (e) { return "adt"; } });
  const setTab = t => { setTabRaw(t); try { window.history.replaceState(null, "", "#" + t); } catch (e) { /* no address bar to update here */ } };
  const orderSuggestion = useMemo(() => { try { return hl7Text && hl7Text.trim() ? tmnpSuggestOrderType(hl7Text) : null; } catch (e) { return null; } }, [hl7Text]); // what the order name says the order is - offered next to the question, never applied
  const [addLineOpen, setAddLineOpen] = useState(false);
  const [addLineAnchor, setAddLineAnchor] = useState("header");   // where the Add line form shows: under the header button, or under the missing-field row that was clicked
  const [addLinePreset, setAddLinePreset] = useState("");
  const translationReady = hl7Text.trim() !== "" && clientEntries.length > 0 && vendorEntries.length > 0;
  const [openLevels, setOpenLevels] = useState({});               // which Timeless-side lists (required / conditional / optional) are expanded - all start collapsed
  const feedBaseHints = useMemo(() => { try { return hl7Text && hl7Text.trim() ? tmnpFeedBaseHints(hl7Text) : null; } catch (e) { return null; } }, [hl7Text]); // what the message says that could be the feed base - offered, never applied
  const [feedBaseOpen, setFeedBaseOpenRaw] = useState(false);    // the "Add a missing item" form (feed base, fortifier, calories, route ...)
  const [editLineOpen, setEditLineOpen] = useState(false);       // the "Edit a line" form - one line the client sent, changed to anything
  const [editLinePreset, setEditLinePreset] = useState("");      // the client line it opens on
  const setFeedBaseOpen = v => { if (v) setEditLineOpen(false); setFeedBaseOpenRaw(v); };   // the two forms take the same spot: opening one closes the other
  const [addKind, setAddKind] = useState("feedBase");           // what that form is adding
  // the steps after "Validate CPOE message": answer what each field is -> add what is missing -> Confirm -> which feed base each goes with -> Translate
  const [itemsConfirmed, setItemsConfirmed] = useState(false);
  const [editorOpen, setEditorOpen] = useState(false);          // the translation editor below is folded away until it is clicked open
  const [notesOpen, setNotesOpen] = useState(false);            // the star under the translated message
  const reopenItems = () => { setItemsConfirmed(false); setTranslateShown(false); };   // an item was added: the questions are asked again
  // what the Message rules check says a line should be (FEED_BASE -> FEED_BASE_B ...): the Edit form shows it as a callout, the person decides
  const editSuggestions = useMemo(() => (messageRules && messageRules.checks ? messageRules.checks.flatMap(c => c.edits || []) : []), [messageRules]);
  const openEditLine = (segment = "") => {
    const start = segment || (editSuggestions.map(editSegmentFor).find(Boolean) || "");
    setEditLinePreset(start);
    setFeedBaseOpenRaw(false);
    setEditLineOpen(true);
  };
  const toggleEditLine = want => { if (want) openEditLine(); else setEditLineOpen(false); };
  const editForm = editLineOpen ? (
    <EditLineForm key={editLinePreset || "none"} lines={editableLines} preset={editLinePreset} suggestions={editSuggestions} rawText={hl7Text}
      onApply={editClientLine} onClose={() => setEditLineOpen(false)} />
  ) : null;
  const identifiersRef = useRef(null);
  const translationRef = useRef(null);
  const [exportStatus, setExportStatus] = useState(null);   // result of the last Word / Excel download
  // what the translated message already carries, so the "Add a missing item" form can say so: a fortifier goal with no fortifier name next to it
  const addFacts = useMemo(() => {
    const ids = [];
    String(transformedMessage.text || "").split("\n").forEach(l => {
      const p = l.split("|");
      if (p[0] === "OBX") ids.push({ id: ((p[3] || "").split("^")[0] || "").trim().toUpperCase(), value: ((p[5] || "").split("^")[0] || "").trim() });
      else if (p[0] === "NTE") { const c = (p[3] || "").split("^"); ids.push({ id: (c[0] || "").trim().toUpperCase(), value: (c[2] || "").trim() }); }
    });
    const goal = ids.find(r => /^FORTIFIERCAL(_\d+)?$/.test(r.id));
    const named = ids.some(r => /^FORTIFIER(_\d+)?$/.test(r.id));
    const rxBase = String(transformedMessage.text || "").split("\n").filter(l => /^RXC\|B\|/.test(l)).length;
    const feedBaseCount = ids.filter(r => /^FEED_BASE(_[A-Z])?$/.test(r.id)).length + rxBase;
    return { goalWaiting: goal && !named ? goal.value : "", feedBaseCount };
  }, [transformedMessage.text]);
  const addMissing = {
    kind: addKind, onKind: setAddKind, msgType: (hl7Summary && hl7Summary.msgType) || "", defaultSeg: feedBaseDefaultSeg, hints: feedBaseHints, facts: addFacts,
    targets: detailTargets,
    onAddFeedBase: p => { addFeedBase(p); reopenItems(); },
    onAddLine: (...a) => { addLine(...a); reopenItems(); },
  };
  const [disregardedOpen, setDisregardedOpen] = useState(false); // the list of fields the document doesn't ask for
  const vendorLabel = (vendor || "").trim() || "the loaded requirements";
  const [extrasOpen, setExtrasOpen] = useState(false);           // the "extra fields sent by the EHR" table (closed until asked for)
  const [levelFilter, setLevelFilter] = useState(null);   // "required" | "conditional" - set by clicking a summary box, so the table shows the fields behind the number
  const reportTableRef = useRef(null);
  const [otherFor, setOtherFor] = useState("");   // the field whose "Other - type an identifier" box is open
  const [otherText, setOtherText] = useState("");
  const groupRank = g => { const i = GROUP_ORDER.indexOf(g); return i === -1 ? GROUP_ORDER.indexOf("Optional fields") + 0.5 : i; };
  /** What picking an entry in a field's "This means..." list does. */
  const chooseTranslation = (segment, value) => {
    if (!value) return;
    if (value === NA_VALUE) { markNotApplicable(segment); return; }
    if (value === OMIT_VALUE) { leaveOut(segment); return; }
    if (value === OTHER_VALUE) { setOtherFor(segment); setOtherText(""); return; }
    const { vendorId, identifier } = parseOptionValue(value);
    applyTranslation(segment, vendorId, identifier);
  };
  const routeRows = translatedReport ? translatedReport.rows.filter(r => r.clientId && r.clientValue && conceptOfVendor(r.vendorSegment, r.label) === "route") : [];
  // what the interface rules (fails / warnings) say about the message as sent and after translation
  const rulesCounts = rules => (rules && rules.summary ? { fail: rules.checks.filter(c => c.status === "fail").length, warn: rules.checks.filter(c => c.status === "warn").length } : null);
  const rulesA = rulesCounts(messageRulesAsSent), rulesT = rulesCounts(messageRules);
  const plural = (n, w) => `${n} ${w}${n === 1 ? "" : "s"}`;
  const rulesText = c => (c ? `${plural(c.fail, "fail")}, ${plural(c.warn, "warning")}` : "");
  const rulesMoved = !!(rulesA && rulesT && (rulesA.fail !== rulesT.fail || rulesA.warn !== rulesT.warn));
  const covDelta = asSentReport && translatedReport ? translatedReport.coveragePct - asSentReport.coveragePct : 0;
  const deltaText = d => `${d > 0 ? "+" : ""}${d} pt${Math.abs(d) === 1 ? "" : "s"}`;
  const stageNote = (() => {
    if (!asSentReport || !translatedReport) return "";
    const a = asSentReport, t = translatedReport;
    const hiddenCount = edits.filter(e => e.kind === "na").length;   // hiding a field as "not applicable" changes nothing in the message or the score
    const changes = t.translatedFields.length + (edits.length - hiddenCount) + (idPanelActive ? Object.keys(identifierMap).length + Object.keys(groupMap).length : 0);
    if (t.readinessPct !== a.readinessPct) return `Translation moved readiness from ${a.readinessPct}% to ${t.readinessPct}%.`;
    if (changes === 0) return `Nothing has been translated yet, so both checks see the same message.${hiddenCount ? ` (${hiddenCount} field(s) hidden as not applicable - that doesn't change the score.)` : ""} Map a field, add a line or correct a value and the second check will move.`;
    const open = t.requiredMissing + t.requiredValueMismatch;
    const moved = [];
    if (t.coveragePct !== a.coveragePct) moved.push(`all listed fields ${a.coveragePct}% to ${t.coveragePct}% (${deltaText(t.coveragePct - a.coveragePct)})`);
    if (rulesMoved) moved.push(`interface rules ${rulesText(rulesA)} to ${rulesText(rulesT)}`);
    return `Same % because the ${changes} change(s) so far did not fix a required field or an open interface-rule item - readiness counts both.${moved.length ? ` What did move: ${moved.join("; ")}.` : ""}${open > 0 ? ` ${open} required field(s) are still open - map or add them.` : ""}${t.ruleOpen > 0 ? ` ${t.ruleOpen} interface-rule item(s) are still open - see the list below.` : ""}`;
  })();
  const nameOf = r => { if (/\(or /.test(r.displaySegment || "")) return ""; if (/^(OBX|NTE|OBXNTE)\|/.test(r.vendorSegment || "") && r.label) return `(${r.label.replace(/\s*\([^)]*\)\s*$/, "").trim() || r.label})`; /* "RXO-1.2 (or ODS-3.1, or OBR-4.1)" already says which field it is */ const v = vendorEntries.find(x => x.id === r.vendorId); const n = friendlyNameFor(v); return n && n !== r.vendorSegment && !/^(OBX|NTE|OBXNTE)\|/.test(r.vendorSegment) ? `(${n})` : (r.label && r.label.length <= 60 && !/^\(unnamed/.test(r.label) ? `(${r.label})` : (r.note ? `(${r.note.length > 70 ? r.note.slice(0, 67) + "..." : r.note})` : "")); };
  const openAddLine = (vendorId = "") => { setAddLinePreset(vendorId); setAddLineAnchor(vendorId ? "row" : "header"); setAddLineOpen(true); setEditorOpen(true); };
  /** The Add line form itself - shown right under whichever button opened it. */
  const addLineForm = () => (
    <AddLineForm key={addLinePreset || "none"} options={addLineOptions} initialVendorId={addLinePreset}
      onAdd={(vendorId, value, group) => { addLine(vendorId, value, group); setAddLineOpen(false); }} onClose={() => setAddLineOpen(false)} />
  );
  const rowFormFor = addLineOpen && addLineAnchor === "row" ? addLinePreset : "";
  /** From a "Missing from this message" prompt in the Message translation box: open the add form on that kind of line and bring it into view. */
  const openFix = kind => {
    setAddKind(kind || "feedBase");
    setFeedBaseOpen(true);
    setTimeout(() => { const el = identifiersRef.current || translationRef.current; if (el && el.scrollIntoView) el.scrollIntoView({ behavior: "smooth", block: "center" }); }, 50);
  };
  /** Word (.docx) or Excel (.xlsx) copy of the compatibility report - both checks, the changes, the translated message and the rules check. */
  const downloadReport = async kind => {
    setExportStatus(null);
    try {
      const model = buildExportModel({ ehr, vendor, workflowLabel, hl7Summary, asSentReport, translatedReport, transformedMessage, translationForms, calorieFormat, messageRules, messageRulesAsSent, edits, translationChanges, disregardedCount: disregardedFields.length });
      const bytes = kind === "docx" ? buildDocx(model) : buildXlsx(model);
      const res = await saveReportFile(reportFileName(ehr, vendor, kind), bytes, kind === "docx" ? DOCX_MIME : XLSX_MIME);
      setExportStatus(res.ok ? { state: "done", text: `Report saved: ${res.filename}` } : { state: "error", text: res.message });
    } catch (e) {
      setExportStatus({ state: "error", text: `The report couldn't be built: ${e && e.message ? e.message : e}` });
    }
  };
  // required fields still failing after translation - the exact reason the score is not 100%
  const openRequired = translatedReport ? translatedReport.rows.filter(r => r.applicable && r.level === "required" && (r.status === "missing" || r.status === "value-mismatch")) : [];
  const disregardedBySegment = (() => {
    const m = {};
    disregardedFields.forEach(f => { const t = segmentTypeOf(f.entry.segment) || "other"; m[t] = (m[t] || 0) + 1; });
    return Object.entries(m).map(([k, v]) => `${k} ${v}`).join(", ");
  })();
  const sortedFields = list => list.map(f => ({ ...f, info: fieldInfoFor(f.entry) }))
    .sort((x, y) => (x.info.concept ? 0 : 1) - (y.info.concept ? 0 : 1)); // fields that look like feed volume / route / calories first
  // ---- "doesn't apply" in bulk, so a long list never means a click per field
  const hiddenNA = edits.filter(e => e.kind === "na");
  const decisionRows = sortedFields(decisionFields);
  /** The tool's suggestion for what to hide: fields that are not an OBX / NTE label, look like nothing the requirements ask for, and have no suggested requirement. */
  const suggestedToHide = decisionRows.filter(f => !identifierNameOf(f.entry.segment) && !f.info.concept && !f.options.some(o => !o.special && o.group === SUGGESTED_GROUP));
  const decisionBySegment = (() => {
    const m = new Map();
    decisionRows.forEach(f => { const t = segmentTypeOf(f.entry.segment) || "other"; m.set(t, (m.get(t) || 0) + 1); });
    return [...m.entries()];
  })();
  const hideRows = rows => markNotApplicableMany(rows.map(f => f.entry.segment));
  /** One client field with its "This means..." list (and the Grp: priority list for OBX / NTE lines). */
  const renderUnmappedRow = ({ entry: c, options: rowOptions, info }, i) => {
    const idName = identifierNameOf(c.segment);
    const selectOptions = [...rowOptions].sort((x, y) => groupRank(x.group) - groupRank(y.group))
      .map(opt => ({ value: opt.value, label: opt.label, description: opt.description, group: opt.group }));
    return (
      <div key={c.segment + i} data-testid="unmapped-row" className="bg-amber-50 border border-amber-100 rounded-md p-2 space-y-1.5">
        <div className="flex flex-wrap lg:flex-nowrap items-center gap-2 text-sm">
          <div className="lg:w-[30%] lg:flex-shrink-0 min-w-0 flex-1">
            <span className="hl7-mono text-xs text-stone-700">{idName || c.segment}</span>
            <span className="text-stone-400 text-xs"> = "{c.value}"</span>
            {info.description && <div className="text-[11px] text-stone-500 truncate" title={info.description}>{info.description}</div>}
            {info.conceptLabel && <div className="text-[10px] text-sky-800">looks like: {info.conceptLabel}</div>}
          </div>
          <ChevronRight size={14} className="text-stone-400 flex-shrink-0" />
          <SearchableSelect className="flex-1 min-w-[220px]" options={selectOptions} value="" clearOnSelect testId="translate-select"
            placeholder="This means... (type to search, or pick a requirement)"
            onChange={value => chooseTranslation(c.segment, value)} />
          {info.isIdentifier && (
            <GroupSelect value={info.groupEdit} current={info.group} onChange={v => setGroup(c.segment, v)} testId="group-select" />
          )}
        </div>
        {otherFor === c.segment && (
          <form data-testid="other-identifier" className="flex flex-wrap items-center gap-2 pl-1"
            onSubmit={e => { e.preventDefault(); if (otherText.trim()) { (idName ? applyTypedIdentifier : applyTranslationOther)(c.segment, otherText); setOtherFor(""); setOtherText(""); } }}>
            <span className="text-[11px] text-stone-500">{idName ? `Identifier to send in ${/^NTE/.test(c.segment) ? "NTE-3.1" : "OBX-3.1"}:` : "Timeless field it means:"}</span>
            <input data-testid="other-identifier-input" autoFocus value={otherText} onChange={e => setOtherText(e.target.value)} placeholder={idName ? "e.g. FEED_BASECAL_F" : "e.g. PV1-7.2"}
              className="hl7-mono text-xs border border-stone-300 rounded px-2 py-1.5 w-56 bg-white" />
            <button type="submit" className="px-2.5 py-1 text-xs rounded-md border border-[#005399] text-[#005399] bg-white hover:bg-[#EEF2F8]">Use it</button>
            <button type="button" onClick={() => setOtherFor("")} className="px-2 py-1 text-xs text-stone-500 hover:text-stone-800">Cancel</button>
          </form>
        )}
        {info.concept === "route" && routeVendorId && (
          <div className="flex justify-end">
            <RouteSelect testId="route-select" onPick={r => addLine(routeVendorId, r)} />
          </div>
        )}
      </div>
    );
  };

  // new message / other requirement set -> start the translation again
  const parseMessage = () => { clearEdits(); setFeedBaseOpen(false); setEditLineOpen(false); reopenItems(); handleParseHL7(); };
  // pasting a message reads it straight away, so the next step never waits on a button that was missed
  const onPasteMessage = e => { const box = e.currentTarget; setTimeout(() => { clearEdits(); handleParseHL7(box.value); }, 0); };
  const resetAdt = () => { setAdtText(""); setAdtAnswers({}); setAdtShown(null); setAdtStatus(null); };
  const clearCpoe = () => { clearEdits(); clearClientEntries(); setFacility({}); setCpoeValidatedFor(null); };   // each tab clears only its own message
  // ---- ADT box
  const askAdt = (id, v) => {
    setAdtStatus(null);
    setAdtAnswers(prev => { const n = { ...prev, [id]: v }; if (id === "multi" && v === "no") delete n.unique; return n; });
  };
  const showResults = () => setScrollTick(t => t + 1);
  const validateAdt = () => {
    if (!adtTextOk || !adtDone) return;
    const active = Object.fromEntries(adtQs.map(q => [q.id, adtAnswers[q.id]]));
    setAdtStatus(null);
    setAdtShown({ text: adtText, key: adtKey, result: checkAdtMessage(adtText, active) });
    showResults();
  };
  const downloadAdt = async () => {
    setAdtStatus(null);
    try {
      const model = buildAdtExportModel({ result: adtCurrent, answers: adtCurrent.answers, requirementsLabel: ADT_REQUIREMENTS_LABEL });
      const res = await saveReportFile(adtReportFileName(adtCurrent), buildAdtDocx(model), DOCX_MIME);
      setAdtStatus(res.ok ? { state: "done", text: `Report saved: ${res.filename}` } : { state: "error", text: res.message });
    } catch (e) {
      setAdtStatus({ state: "error", text: `The report couldn't be built: ${e && e.message ? e.message : e}` });
    }
  };
  // ---- CPOE box: Validate reads the message (if it was typed rather than pasted) and then shows the Message rules check
  const cpoeCanValidate = hl7Text.trim() !== "" && kind !== "adt" && !cancel && facilityAnswered(facility);
  const cpoeShown = cpoeValidatedFor !== null && cpoeValidatedFor === hl7Text && kind !== "adt" && !cancel;
  // a new message, or the box was cleared: the steps start again
  React.useEffect(() => { if (!cpoeShown) { setItemsConfirmed(false); setTranslateShown(false); setEditorOpen(false); setNotesOpen(false); } }, [cpoeShown]);
  const validateCpoe = () => {
    if (!cpoeCanValidate) return;
    if (!(hl7Summary && hl7Summary.source === hl7Text)) { clearEdits(); setFeedBaseOpen(false); setEditLineOpen(false); handleParseHL7(hl7Text); }
    setCpoeValidatedFor(hl7Text);
    showResults();
  };
  // a message pasted on the wrong tab moves across with one click
  const moveToAdt = () => { const t = hl7Text; clearEdits(); clearClientEntries(); setFacility({}); setCpoeValidatedFor(null); setAdtText(t); setAdtAnswers({}); setAdtShown(null); setAdtStatus(null); setTab("adt"); };
  const moveToCpoe = () => { const t = adtText; resetAdt(); clearEdits(); setFeedBaseOpen(false); setEditLineOpen(false); setHl7Text(t); handleParseHL7(t); setFacility({}); setCpoeValidatedFor(null); setTab("cpoe"); };
  React.useEffect(() => {
    if (!scrollTick) return undefined;
    const id = setTimeout(() => { const el = (tab === "adt" ? adtResultsRef : resultsRef).current; if (el && el.scrollIntoView) el.scrollIntoView({ behavior: "smooth", block: "start" }); }, 60);
    return () => clearTimeout(id);
  }, [scrollTick]);
  const resetVendor = () => { resetTranslation(); resetVendorEntries(); };

  return (
    <div className="max-w-6xl mx-auto p-6 space-y-6 bg-[#EEF2F8] min-h-screen" style={{ fontFamily: "'IBM Plex Sans', ui-sans-serif, system-ui, sans-serif" }}>
      <style>{`
        @import url('https://fonts.googleapis.com/css2?family=IBM+Plex+Mono:wght@500;600&family=IBM+Plex+Sans:wght@400;500;600;700&display=swap');
        .hl7-mono { font-family: 'IBM Plex Mono', ui-monospace, monospace; }
        .signal-teal { color: #005399; }
        .signal-amber { color: #B8792A; }
        .signal-brick { color: #A8433A; }
      `}</style>
      <div className="rounded-lg px-5 py-4 flex flex-wrap items-center gap-x-5 gap-y-3" style={{ backgroundColor: "#263B7E" }}>
        <div className="bg-white rounded-md px-3 py-2 flex-shrink-0" data-testid="brand-logo">
          <img src={TIMELESS_LOGO} width={TIMELESS_LOGO_SIZE[0]} height={TIMELESS_LOGO_SIZE[1]} alt="Timeless Medical Systems" style={{ height: 40, width: "auto", display: "block" }} />
        </div>
        <div className="space-y-1 min-w-0">
          <h1 className="text-xl sm:text-2xl font-semibold text-white tracking-tight flex items-center gap-2">
            <ListChecks className="text-[#35C8EA] flex-shrink-0" size={22} />
            Interface Readiness Checker
          </h1>
          <div className="text-sm text-[#C3D6F5]">Check an HL7 message against the TMNP interface requirements before it goes live.</div>
        </div>
      </div>
      <div data-testid="workflow-tabs-wrap">
        <div role="tablist" aria-label="Which message to test" data-testid="workflow-tabs" className="flex gap-1 pl-1"
          onKeyDown={e => { if (e.key === "ArrowLeft" || e.key === "ArrowRight") { e.preventDefault(); const t = tab === "adt" ? "cpoe" : "adt"; setTab(t); setTimeout(() => { const el = document.getElementById("tab-" + t); if (el) el.focus(); }, 0); } }}>
          {[["adt", "ADT message", adtText.trim() !== ""], ["cpoe", "CPOE message (ORM / RDE)", hl7Text.trim() !== ""]].map(([id, label, has]) => (
            <button key={id} type="button" role="tab" id={`tab-${id}`} aria-selected={tab === id} aria-controls={`panel-${id}`} tabIndex={tab === id ? 0 : -1}
              data-testid={`tab-${id}`} onClick={() => setTab(id)}
              className={`px-5 py-2.5 text-sm font-semibold rounded-t-lg border border-b-0 flex items-center gap-2 ${tab === id ? "bg-white text-[#263B7E] border-stone-200" : "bg-[#DCE5F3] text-stone-600 border-transparent hover:bg-[#E4EBF7]"}`}
              style={tab === id ? { marginBottom: -1, position: "relative", zIndex: 1 } : undefined}>
              {label}
              <span className={`inline-block w-1.5 h-1.5 rounded-full ${has ? "bg-[#35C8EA]" : "bg-stone-300"}`} title={has ? "Message pasted" : "No message yet"} />
            </button>
          ))}
        </div>
        <div data-testid="how-it-works" className={`bg-white border border-stone-200 rounded-lg px-5 py-4 ${tab === "adt" ? "rounded-tl-none" : ""}`}>
          {[
            { id: "adt", title: "Testing an ADT message", steps: [
              <>Paste it in the box below and answer the short questions.</>,
              <>Press <b>Validate ADT message</b> - the tool checks it against the built-in ADT requirements for that event.</>,
              <><b>Next:</b> fix any Fail or Warn in the Message rules check, validate again, then download the report.</>,
            ] },
            { id: "cpoe", title: "Testing a CPOE message (ORM / RDE)", steps: [
              <>Paste it in the box below, say what kind of order it is (standard feed, OIT, NPO, consent or standalone modular) and answer the facility questions.</>,
              <>Press <b>Validate CPOE message</b> - the tool checks it against the Timeless-side rules for that kind of order only, and the windows (current message, compatibility, translation) open below.</>,
              <><b>Next:</b> confirm the field identifiers and translation shown below, then generate the compatibility report.</>,
            ] },
          ].filter(card => card.id === tab).map(card => (
            <div key={card.id} data-testid={`how-${card.id}`} className="min-w-0">
              <div className="text-xs font-semibold uppercase tracking-wide text-[#263B7E] mb-1.5">{card.title}</div>
              <ol className="text-xs text-stone-600 space-y-1 list-decimal pl-4">
                {card.steps.map((st, k) => <li key={k}>{st}</li>)}
              </ol>
            </div>
          ))}
        </div>
      </div>

      <div id="panel-adt" role="tabpanel" aria-labelledby="tab-adt" data-testid="panel-adt" className={tab === "adt" ? "space-y-6" : "hidden"}>
      <div data-testid="input-panels-adt" className="grid grid-cols-2 gap-5">
        <div className="bg-white border border-stone-200 rounded-lg overflow-hidden min-w-0">
          <div className="text-white px-4 py-3 flex items-center justify-between gap-2" style={{ backgroundColor: "#005399" }}>
            <div className="flex items-center gap-2">
              <Building2 size={18} />
              <div><div className="font-medium text-sm flex items-center gap-2">Paste your ADT message
                <span className={`inline-block w-1.5 h-1.5 rounded-full ${adtText.trim() ? "bg-[#35C8EA]" : "bg-white/25"}`} title={adtText.trim() ? "Message pasted" : "No message yet"} /></div>
                <div className="text-xs" style={{ color: "#CFE6F9" }}>Paste a real ADT message - the tool reads its event from MSH-9</div></div>
            </div>
            <button type="button" data-testid="adt-clear" onClick={resetAdt} className="text-[11px] bg-white/15 hover:bg-white/25 text-white border border-white/30 rounded px-2 py-1 self-start flex-shrink-0 whitespace-nowrap">Clear</button>
          </div>
          <div data-testid="adt-box" className="p-4 space-y-2">
            <label className="flex items-center gap-2 text-xs font-medium text-stone-500 uppercase tracking-wide"><ScanText size={13} className="flex-shrink-0" /> Paste your ADT message here</label>
            <textarea data-testid="adt-message" value={adtText} onChange={e => setAdtText(e.target.value)} rows={4}
              placeholder={"MSH|^~\\&|...|ADT^A01|...\nEVN|A01|...\nPID|1||MRN06579||DUCK^DONALD^D...\nPV1|1|I|NICU^101^A1..."}
              className="w-full text-xs hl7-mono border border-stone-200 rounded px-2 py-1" />
            {adtText.trim() !== "" && !adtTextOk && (
              <div data-testid="adt-wrong-box" className="text-xs bg-amber-50 border border-amber-200 rounded p-2 text-amber-900 flex flex-wrap items-center gap-x-3 gap-y-1">
                <span>{adtKind === "cpoe" ? "This is a CPOE (ORM / RDE) message, not an ADT message." : `This is a ${adtType.type}${adtType.event ? "^" + adtType.event : ""} message, not an ADT message.`}</span>
                {adtKind === "cpoe" && <button type="button" data-testid="adt-move-to-cpoe" onClick={moveToCpoe} className="underline text-[#005399] hover:text-[#263B7E]">Move it to the CPOE tab</button>}
              </div>
            )}
            {adtTextOk && (
              <>
                <div data-testid="adt-detected-note" className="text-xs bg-green-50 border border-green-200 rounded p-2 text-green-800">
                  {adtType && adtType.type === "ADT"
                    ? <>Detected message type: <strong>ADT^{adtEvent}</strong>{SUPPORTED_EVENTS[adtEvent] ? ` - ${SUPPORTED_EVENTS[adtEvent]}` : ""}. Checked against the built-in TMNP requirements (June 2, 2026).</>
                    : <>No message type was found in MSH-9. Validate will say what is missing.</>}
                </div>
                <div data-testid="adt-questions" className="rounded-md border border-[#005399]/25 bg-[#EEF2F8]/60 p-2 space-y-2">
                  <div className="text-xs font-semibold text-[#263B7E] flex items-center gap-1.5"><ListChecks size={13} /> A few quick questions - they change what is required</div>
                  {adtVisibleQs.map(q => (
                    <QuestionRow key={q.id} testId={`adt-question-${q.id}`} id={q.id} testPrefix="adt" n={adtQs.indexOf(q) + 1} question={q.question} help={q.help}
                      value={adtAnswers[q.id]} onChange={v => askAdt(q.id, v)} />
                  ))}
                </div>
                <div className="flex flex-wrap items-center gap-3">
                  <button type="button" data-testid="adt-validate" disabled={!adtDone} onClick={validateAdt}
                    className={`px-4 py-2 text-sm rounded-md font-medium shadow-sm text-white flex items-center gap-1.5 ${adtDone ? "hover:bg-[#00417A]" : "opacity-40 cursor-not-allowed"}`} style={{ backgroundColor: "#005399" }}>
                    <ListChecks size={14} /> Validate ADT message
                  </button>
                  {!adtDone && <span data-testid="adt-validate-hint" className="text-xs text-stone-500">Answer the questions above to turn this on.</span>}
                </div>
              </>
            )}
          </div>

        </div>

        <div className="bg-white border border-stone-200 rounded-lg overflow-hidden min-w-0">
          <div className="text-white px-4 py-3 flex items-center justify-between gap-2" style={{ backgroundColor: "#263B7E" }}>
            <div className="flex items-center gap-2">
              <Stethoscope size={18} />
              <div><div className="font-medium text-sm flex items-center gap-2">Timeless side
                <span className={`inline-block w-1.5 h-1.5 rounded-full ${vendorEntries.length > 0 ? "bg-[#35C8EA]" : "bg-white/25"}`} title={vendorEntries.length > 0 ? "Requirements loaded" : "No requirements yet"} /></div>
                <div className="text-xs" style={{ color: "#CFE6F9" }}>ADT requirements</div></div>
            </div>
          </div>

            <div data-testid="adt-requirements" className="p-4 space-y-2 max-h-[560px] overflow-y-auto">
              <div className="text-xs font-medium text-stone-700">{ADT_REQUIREMENTS_LABEL}</div>
              <div className="text-[11px] text-stone-500">Built in - the ADT requirements do not change from one project to the next. A conditional field is only required in the cases named next to it.</div>
              {(["required", "conditional", "optional"]).map(level => {
                const rows = ADT_REQUIREMENT_LIST.filter(r => r.level === level);
                return (
                  <div key={level} data-testid={`adt-rule-list-${level}`}>
                    <div className={`rounded border px-2 py-1.5 text-xs font-semibold uppercase tracking-wide flex items-center gap-1.5 ${LEVEL_STYLE[level].header}`}>
                      <span className={`w-2 h-2 rounded-full ${LEVEL_STYLE[level].dot}`} /> {level} ({rows.length})
                    </div>
                    <div className="mt-1 pl-1 space-y-1">
                      {rows.map(r => (
                        <div key={r.field} className="text-xs flex flex-wrap items-baseline gap-x-2 gap-y-0.5 border-b border-stone-100 py-1">
                          <span className="hl7-mono font-medium text-stone-800">{r.field}</span>
                          <span className="text-stone-700">{r.name}</span>
                          {r.note && <span className="text-[11px] text-stone-500">{r.note}</span>}
                        </div>
                      ))}
                    </div>
                  </div>
                );
              })}
            </div>
        </div>
      </div>

      {adtRules && (
        <div ref={adtResultsRef} data-testid="validation-results" className="space-y-4 scroll-mt-4">
          <ErrorBoundary label="ADT result">
            <MessageRulesCheck testId="adt-rules" rules={adtRules} footer={
              <div className="flex flex-wrap items-center gap-3 pt-2 border-t border-stone-100">
                <button type="button" data-testid="adt-download" onClick={downloadAdt}
                  className="px-3 py-1.5 text-xs rounded-md flex items-center gap-1 font-medium shadow-sm border border-[#005399] text-[#005399] bg-white hover:bg-[#EEF2F8]"><Download size={13} /> Download result (Word)</button>
                {adtStatus && <span data-testid="adt-download-status" className={`text-xs ${adtStatus.state === "error" ? "text-red-700" : "text-emerald-700"}`}>{adtStatus.text}</span>}
              </div>
            } />
          </ErrorBoundary>
        </div>
      )}
      </div>

      <div id="panel-cpoe" role="tabpanel" aria-labelledby="tab-cpoe" data-testid="panel-cpoe" className={tab === "cpoe" ? "space-y-6" : "hidden"}>
      <div data-testid="input-panels-cpoe" className="grid grid-cols-2 gap-5">
        <div className="bg-white border border-stone-200 rounded-lg overflow-hidden min-w-0">
          <div className="text-white px-4 py-3 flex items-center justify-between gap-2" style={{ backgroundColor: "#005399" }}>
            <div className="flex items-center gap-2">
              <Building2 size={18} />
              <div><div className="font-medium text-sm flex items-center gap-2">Paste your CPOE message
                <span className={`inline-block w-1.5 h-1.5 rounded-full ${hl7Text.trim() ? "bg-[#35C8EA]" : "bg-white/25"}`} title={hl7Text.trim() ? "Message pasted" : "No message yet"} /></div>
                <div className="text-xs" style={{ color: "#CFE6F9" }}>Paste a real ORM / RDE order message</div></div>
            </div>
            <button type="button" data-testid="cpoe-clear" onClick={clearCpoe} className="text-[11px] bg-white/15 hover:bg-white/25 text-white border border-white/30 rounded px-2 py-1 self-start flex-shrink-0 whitespace-nowrap">Clear</button>
          </div>
          <div data-testid="cpoe-box" className="p-4 border-b border-stone-100 space-y-2">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <label className="flex items-center gap-2 text-xs font-medium text-stone-500 uppercase tracking-wide"><ScanText size={13} className="flex-shrink-0" /> Paste your CPOE message here</label>
              <button data-testid="cpoe-parse" onClick={parseMessage} className="px-3 py-1.5 text-xs text-white hover:bg-[#00417A] rounded-md flex items-center gap-1 font-medium flex-shrink-0 shadow-sm" style={{ backgroundColor: "#005399" }}><Wand2 size={13} /> Parse message</button>
            </div>
            <textarea data-testid="client-message" value={hl7Text} onChange={e => setHl7Text(e.target.value)} onPaste={onPasteMessage} rows={5}
              placeholder={"MSH|^~\\&|...|RDE^O11|...\nPID|1|MPID014569|MRN06579||DUCK^DONALD^D...\nPV1|1||NICU^101^A1..."}
              className="w-full text-xs hl7-mono border border-stone-200 rounded px-2 py-1" />
            {hl7Summary && hl7Summary.error && (
              <div className="text-xs bg-red-50 border border-red-200 rounded p-2 text-red-800">Parsing failed: {hl7Summary.error}. Please share this message so it can be fixed.</div>
            )}
            {hl7Summary && !hl7Summary.error && (
              <div className="text-xs bg-green-50 border border-green-200 rounded p-2 text-green-800">
                Extracted {hl7Summary.count} field(s) - replaces the list below.
                {hl7Summary.msgType && <div className="mt-1 font-medium">Detected message type: {hl7Summary.msgType}^{hl7Summary.trigger} ({hl7Summary.workflow} workflow)</div>}
                {!hl7Summary.msgType && <div className="mt-1 text-amber-700">Could not detect a message type (no MSH-9 found) - the report will compare against all loaded Timeless requirements regardless of workflow.</div>}
              </div>
            )}
            {kind === "adt" && (
              <div data-testid="cpoe-wrong-box" className="text-xs bg-amber-50 border border-amber-200 rounded p-2 text-amber-900 flex flex-wrap items-center gap-x-3 gap-y-1">
                <span>This is an ADT message, not a CPOE message.</span>
                <button type="button" data-testid="cpoe-move-to-adt" onClick={moveToAdt} className="underline text-[#005399] hover:text-[#263B7E]">Move it to the ADT tab</button>
              </div>
            )}
            {cancel && kind !== "adt" && (
              <div data-testid="cpoe-cancel-note" className="text-xs bg-amber-50 border border-amber-200 rounded p-2 text-amber-900">
                <b>This is a cancel message.</b> ORC-1.1 = {cancel.code} cancels order {cancel.orderId || "(no ORC-2.1)"}, which already exists in Timeless. Cancel messages are not translated or checked here. A new order sends NW, PA or CH in ORC-1.1.
              </div>
            )}
            {hl7Text.trim() !== "" && kind !== "adt" && !cancel && (
              <>
                <ErrorBoundary label="Facilities"><FacilityQuestions facility={facility} onChange={setFacility} suggestion={orderSuggestion} /></ErrorBoundary>
                <div className="flex flex-wrap items-center gap-3">
                  <button type="button" data-testid="cpoe-validate" disabled={!cpoeCanValidate} onClick={validateCpoe}
                    className={`px-4 py-2 text-sm rounded-md font-medium shadow-sm text-white flex items-center gap-1.5 ${cpoeCanValidate ? "hover:bg-[#00417A]" : "opacity-40 cursor-not-allowed"}`} style={{ backgroundColor: "#005399" }}>
                    <ListChecks size={14} /> Validate CPOE message
                  </button>
                  {!cpoeCanValidate && <span data-testid="cpoe-validate-hint" className="text-xs text-stone-500">Answer the questions above to turn this on.</span>}
                </div>
              </>
            )}
          </div>
          <div className="p-4 max-h-[420px] overflow-y-auto">
            {clientEntries.length === 0 && <div className="text-xs text-stone-400 italic">No entries yet - paste a message above or add a row manually.</div>}
            {clientEntries.map(entry => <ClientRow key={entry.id} entry={entry} onChange={updateClientEntry} onRemove={removeClientEntry} />)}
            <button onClick={addClientEntry} className="mt-2 px-2 py-1 text-xs border border-stone-300 rounded-md text-stone-600 flex items-center gap-1"><Plus size={12} /> Add row manually</button>
          </div>
        </div>

        <div className="bg-white border border-stone-200 rounded-lg overflow-hidden min-w-0">
          <div className="text-white px-4 py-3 flex items-center justify-between gap-2" style={{ backgroundColor: "#263B7E" }}>
            <div className="flex items-center gap-2">
              <Stethoscope size={18} />
              <div><div className="font-medium text-sm flex items-center gap-2">Timeless side
                <span className={`inline-block w-1.5 h-1.5 rounded-full ${vendorEntries.length > 0 ? "bg-[#35C8EA]" : "bg-white/25"}`} title={vendorEntries.length > 0 ? "Requirements loaded" : "No requirements yet"} /></div>
                <div className="text-xs" style={{ color: "#CFE6F9" }}>Timeless default rules</div></div>
            </div>
            <button onClick={resetVendor} title="Discard unsaved changes - back to the saved rules (or the built-in list)" className="text-[11px] bg-white/15 hover:bg-white/25 text-white border border-white/30 rounded px-2 py-1 self-start flex-shrink-0 whitespace-nowrap">Reset</button>
          </div>

          <div data-testid="builtin-requirements" className="p-4 border-b border-stone-100 space-y-2">
            <div className="flex items-start justify-between gap-3">
              <div className="min-w-0 flex-1">
                {editingLabel ? (
                  <input type="text" autoFocus data-testid="rules-version-input" value={rulesLabel} placeholder={CPOE_REQUIREMENTS_LABEL}
                    onChange={e => setRulesLabel(e.target.value)} onBlur={() => setEditingLabel(false)}
                    onKeyDown={e => { if (e.key === "Enter" || e.key === "Escape") setEditingLabel(false); }}
                    className="w-full text-xs border border-[#005399] rounded px-2 py-1" />
                ) : (
                  <button type="button" data-testid="rules-version" onClick={() => setEditingLabel(true)} title="Click to rename the version"
                    className="group text-left text-xs font-medium text-stone-700 hover:text-[#005399] break-words">
                    {rulesLabel || CPOE_REQUIREMENTS_LABEL}<span className="hidden group-hover:inline group-focus:inline text-[10px] font-normal text-stone-400"> - click to rename</span>
                  </button>
                )}
              </div>
              {rulesStore.canWrite && (
                <button type="button" data-testid="rules-save" onClick={saveCurrentRules} disabled={!rulesDirty || rulesStatus.state === "saving"}
                  className={`flex-shrink-0 text-xs px-3 py-1.5 rounded-md font-medium text-white ${rulesDirty && rulesStatus.state !== "saving" ? "hover:bg-[#00417A]" : "opacity-40 cursor-not-allowed"}`} style={{ backgroundColor: "#005399" }}>
                  {rulesStatus.state === "saving" ? "Saving..." : "Save rules"}
                </button>
              )}
            </div>
            <div data-testid="rules-status" data-state={rulesStatus.state === "error" ? "error" : !rulesStore.canWrite ? "readonly" : rulesDirty ? "unsaved" : rulesSaved ? "saved" : "builtin"}
              className={`text-[11px] flex items-center gap-2 flex-wrap ${rulesStatus.state === "error" ? "text-red-700" : rulesDirty && rulesStore.canWrite ? "text-amber-700" : "text-stone-500"}`}>
              <span>
                {rulesStatus.state === "error" ? rulesStatus.message
                  : !rulesStore.canWrite ? "View only - you can't save rules here."
                  : rulesDirty ? "Unsaved changes - press Save rules to keep them."
                  : rulesSaved ? (rulesSaved.where === "shared" ? "Saved rules in use - kept for everyone who opens this tool." : "Saved rules in use - kept in this browser only.")
                  : "Built-in rules."}
              </span>
              {rulesSaved && rulesStore.canWrite && !confirmRestore && (
                <button type="button" data-testid="rules-restore" onClick={() => setConfirmRestore(true)} className="underline text-stone-500 hover:text-stone-800">Restore built-in</button>
              )}
              {confirmRestore && (
                <span className="flex items-center gap-2" data-testid="rules-restore-confirm">
                  Forget the saved rules?
                  <button type="button" data-testid="rules-restore-yes" onClick={() => { setConfirmRestore(false); restoreBuiltIn(); }} className="underline text-red-700">Yes, restore</button>
                  <button type="button" onClick={() => setConfirmRestore(false)} className="underline">Cancel</button>
                </span>
              )}
            </div>
          </div>

          <div data-testid="timeless-rule-lists" className="p-4 max-h-[560px] overflow-y-auto space-y-2">
            {(["required", "conditional", "optional"]).map(level => {
              const open = !!openLevels[level];
              const toggle = () => setOpenLevels(o => ({ ...o, [level]: !o[level] }));
              return (
                <div key={level} data-testid={`rule-list-${level}`} data-open={open ? "true" : "false"}>
                  <div className={`flex items-center justify-between rounded border ${LEVEL_STYLE[level].header}`}>
                    <button type="button" onClick={toggle} aria-expanded={open} data-testid={`rule-toggle-${level}`}
                      className="flex-1 min-w-0 text-left px-2 py-1.5 text-xs font-semibold uppercase tracking-wide flex items-center gap-1.5">
                      {open ? <ChevronDown size={13} /> : <ChevronRight size={13} />}
                      <span className={`w-2 h-2 rounded-full ${LEVEL_STYLE[level].dot}`} /> {level} ({groupedVendor[level].length})
                      <span className="hidden lg:inline normal-case font-normal tracking-normal opacity-70 ml-1">{open ? "click to collapse" : "click to expand"}</span>
                    </button>
                    <button onClick={() => { addVendorEntry(level); setOpenLevels(o => ({ ...o, [level]: true })); }} className="text-[11px] flex items-center gap-0.5 opacity-70 hover:opacity-100 px-2 py-1.5 flex-shrink-0"><Plus size={11} /> add</button>
                  </div>
                  {open && (
                    <div className="mt-1 pl-1">
                      {groupedVendor[level].length === 0 && <div className="text-[11px] text-stone-400 italic pl-2 pb-1">none yet</div>}
                      {groupedVendor[level].map(entry => <VendorRow key={entry.id} entry={entry} onChange={updateVendorEntry} onRemove={removeVendorEntry} />)}
                    </div>
                  )}
                </div>
              );
            })}
          </div>
        </div>
      </div>

      {cpoeShown && (
        <div ref={resultsRef} data-testid="cpoe-validation-results" className="space-y-4 scroll-mt-4">
          <ErrorBoundary label="Message rules check">
            <MessageRulesCheck rules={messageRules} />
          </ErrorBoundary>
        </div>
      )}

      {/* the windows below (current message, compatibility, field identifiers, translation, translated message, report) open only once Validate CPOE message has been pressed for this message */}
      {!cpoeShown ? null : (
      <>
      <ProgressStrip hl7Text={hl7Text} clientCount={clientEntries.length} hl7Summary={hl7Summary}
        vendorCount={vendorEntries.length} rulesLabel={rulesLabel}
        onParse={parseMessage} translationReady={translationReady} />
      <ErrorBoundary label="Current message">
      {hl7Text.trim() !== "" && clientEntries.length > 0 && (
        <div data-testid="current-message" className="bg-white border border-stone-200 rounded-lg overflow-hidden">
          <div className="text-white px-4 py-3 flex items-start justify-between gap-3" style={{ backgroundColor: "#005399" }}>
            <div className="min-w-0">
              <div className="font-medium text-sm flex flex-wrap items-center gap-2">
                <ScanText size={16} /> Current message (as sent)
                {asSentReport && <span data-testid="current-message-score" className="text-[11px] font-medium bg-white/15 border border-white/25 rounded px-1.5 py-0.5">Compatibility as sent: {asSentReport.readinessPct}%</span>}
              </div>
              <div className="text-xs mt-0.5" style={{ color: "#CFE6F9" }}>Exactly what the client sent, line by line.{vendorEntries.length > 0 ? " Each line is tagged by the field that identifies it: for an OBX / NTE line that is the identifier (e.g. MOD_BASE), for any other line it is the fields in it. Recognized = that field is in the Timeless requirements as sent. Not recognized = no requirement matches it yet. Hover a tag to see which field decided it." : " Load Timeless requirements to see which lines are recognized."}</div>
            </div>
          </div>
          <div className="p-4 space-y-2">
            {vendorEntries.length > 0 && (
              <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-[11px] text-stone-500">
                <span data-testid="legend-recognized" className="flex items-center gap-1"><span className="inline-block w-2.5 h-2.5 rounded-sm bg-emerald-500" /> recognized field</span>
                <span data-testid="legend-not-recognized" className="flex items-center gap-1"><span className="inline-block w-2.5 h-2.5 rounded-sm bg-amber-400" /> not recognized field</span>
                <span data-testid="legend-bad-value" className="flex items-center gap-1"><span className="inline-block w-2.5 h-2.5 rounded-sm bg-orange-500" /> recognized, but the value isn't accepted</span>
                <span data-testid="current-message-count" className="text-stone-400">{`${currentMessage.counts.ok + currentMessage.counts.bad} recognized, ${currentMessage.counts.map} not recognized${currentMessage.counts.bad ? ` (${currentMessage.counts.bad} with a value not accepted)` : ""}`}</span>
              </div>
            )}
            <div data-testid="current-message-lines" className="max-h-72 overflow-auto bg-stone-900 text-stone-100 rounded-md py-2 text-xs hl7-mono">
              {currentMessage.lines.map((line, i) => {
                const m = currentMessage.marks[i];
                const row = m ? ({ bad: "bg-orange-600/35", map: "bg-amber-500/25", ok: "bg-emerald-500/10" })[m.kind] : "";
                const tag = m ? ({ bad: "bg-orange-500 text-white", map: "bg-amber-400 text-stone-900", ok: "bg-emerald-500 text-white" })[m.kind] : "";
                const tagText = m ? (m.kind === "map" ? "not recognized field" : "recognized field") : "";
                return (
                  <div key={i} data-kind={m ? m.kind : ""} title={m ? lineTagTitle(m) : undefined} className={`flex items-start gap-2 px-2 ${row}`}>
                    <span className="w-6 text-right text-stone-500 select-none flex-shrink-0">{i + 1}</span>
                    <span className="flex-1 whitespace-pre-wrap break-all">{line}</span>
                    {m && <span data-testid="line-tag" className={`text-[10px] px-1.5 rounded flex-shrink-0 mt-0.5 ${tag}`}>{tagText}{m.kind === "bad" && <span className="opacity-90"> - value not accepted</span>}</span>}
                  </div>
                );
              })}
            </div>
          </div>
        </div>
      )}
      </ErrorBoundary>

      <ErrorBoundary label="Compatibility">
      {translationReady && asSentReport && translatedReport && (
        <div data-testid="compatibility" className="bg-white border border-[#005399]/30 rounded-lg p-4 space-y-3">
          <div className="text-sm font-semibold text-[#005399] flex items-center gap-2"><ListChecks size={16} /> Compatibility</div>
          {asSentReport && translatedReport && (
            <div data-testid="stage-strip" className="space-y-1.5">
              <div className="grid grid-cols-1 md:grid-cols-2 gap-2 text-xs">
                <div data-testid="stage-chip-1" className="px-3 py-2 rounded border border-stone-200 bg-stone-50 text-stone-600">
                  <div>1. Message as sent: <strong className="text-sm" style={{ color: "#263B7E" }}>{asSentReport.readinessPct}%</strong> ready</div>
                  <div className="text-[11px] text-stone-400">{asSentReport.requiredAligned} of {asSentReport.required.length} required aligned - {asSentReport.requiredMissing} missing, {asSentReport.requiredValueMismatch} bad value{asSentReport.ruleOpen > 0 ? `; ${asSentReport.ruleOpen} interface-rule item(s) open` : ""}</div>
                  <div className="text-[11px] text-stone-400">all listed fields {asSentReport.coveragePct}%</div>
                  {rulesA && <div data-testid="rules-line-1" className="text-[11px] text-stone-400">interface rules: {rulesText(rulesA)}</div>}
                </div>
                <div data-testid="stage-chip-2" className="px-3 py-2 rounded border border-stone-200 bg-stone-50 text-stone-600">
                  <div>2. After translation: <strong className="text-sm" style={{ color: "#005399" }}>{translatedReport.readinessPct}%</strong> ready</div>
                  <div className="text-[11px] text-stone-400">{translatedReport.requiredAligned} of {translatedReport.required.length} required aligned - {translatedReport.requiredMissing} missing, {translatedReport.requiredValueMismatch} bad value{translatedReport.ruleOpen > 0 ? `; ${translatedReport.ruleOpen} interface-rule item(s) open` : ""}</div>
                  <div className="text-[11px] text-stone-400">all listed fields {translatedReport.coveragePct}%{covDelta !== 0 && <span data-testid="cov-delta" className={`ml-1 font-semibold ${covDelta > 0 ? "text-emerald-700" : "text-red-700"}`}>({deltaText(covDelta)})</span>}</div>
                  {rulesT && <div data-testid="rules-line-2" className="text-[11px] text-stone-400">interface rules: {rulesText(rulesT)}{rulesMoved && <span className="ml-1 font-semibold text-emerald-700">(was {rulesText(rulesA)})</span>}</div>}
                </div>
              </div>
              <div data-testid="stage-note" className="text-[11px] text-stone-500">{stageNote}</div>
              {(openRequired.length > 0 || (translatedReport.ruleOpenItems || []).length > 0) && (
                <div data-testid="open-required" className="text-[11px] text-stone-600">
                  <div className="font-medium">Still open after translation - why it is not 100%:</div>
                  <ul className="list-disc pl-5">
                    {openRequired.map(r => (
                      <li key={r.vendorId}><span className="hl7-mono">{r.displaySegment || r.vendorSegment}</span> {nameOf(r)} - {r.status === "missing" ? `required field not in the message${/^(OBX|NTE|OBXNTE)\|/.test(r.vendorSegment || "") ? ` (its value goes in ${identifierValueField(r.vendorSegment)})` : ""}` : `came as "${r.clientValue}", accepted values are ${r.acceptedValues || "listed in the requirements"}`}</li>
                    ))}
                    {(translatedReport.ruleOpenItems || []).map((c, i) => (
                      <li key={`rule-${i}`} data-testid="open-rule-item"><span className="uppercase font-semibold">{c.status}</span> {c.text}</li>
                    ))}
                  </ul>
                </div>
              )}
              <div data-testid="score-how" className="text-[11px] text-stone-400">How the score works: readiness = required fields aligned &divide; (required fields that apply to this message + open interface-rule fails and warnings) ({translatedReport.requiredAligned} &divide; {translatedReport.required.length + (translatedReport.ruleOpen || 0)}). So it only reads 100% when every required field is aligned and the Message rules check has no fail or warning left (a warning that repeats a missing required field counts once). Fields the client sends that the document doesn't list as required, conditional or optional{disregardedFields.length ? ` (the ${disregardedFields.length} set aside below)` : ""} are not counted. "All listed fields" also counts conditional fields the message doesn't send, which may not apply.</div>
            </div>
          )}
        </div>
      )}
      </ErrorBoundary>

      <ErrorBoundary label="Field identifiers">
        {idPanelActive && (
          <div ref={identifiersRef}>
          <FieldIdentifiersPanel showTools missing={<MissingPrompts rules={messageRules} onAdd={openFix} onEdit={e => openEditLine(editSegmentFor(e))} canEdit={canRenameLine} />} editOpen={editLineOpen} onEditOpen={toggleEditLine} editForm={editForm} feedBaseHints={feedBaseHints} feedBaseOpen={feedBaseOpen} onFeedBaseOpen={setFeedBaseOpen} onAddFeedBase={p => { addFeedBase(p); reopenItems(); }} feedBaseDefaultSeg={feedBaseDefaultSeg} msgType={(hl7Summary && hl7Summary.msgType) || ""} addMissing={addMissing} fields={clientIdentifierFields} optionsFor={identifierOptionsFor} selectionFor={clientSelectionFor}
            identifierMap={clientIdMap} groupMap={clientGroupMap} numMap={clientNumMap} onNum={setClientNumber} onPick={setClientIdentifier} onGroup={setClientGroup} onFill={applySuggestedIdentifiers}
            calorieFormat={calorieFormat} onCalorieFormat={setCalorieFormat} applyMilkDefault={applyMilkDefault} onMilkDefault={setApplyMilkDefault}
            confirmed={itemsConfirmed} onConfirm={() => setItemsConfirmed(true)} onReopen={reopenItems} translated={translateShown} onTranslate={() => setTranslateShown(true)} />
          </div>
        )}
      </ErrorBoundary>

      <ErrorBoundary label="Message translation">
      {translationReady && (
        <div ref={translationRef} data-testid="translation-window" data-open={editorOpen ? "yes" : "no"} className="bg-white border border-amber-300 rounded-lg p-4 space-y-3">
          <div className="flex flex-wrap items-start justify-between gap-x-3 gap-y-2">
            <div className="text-sm font-semibold text-amber-800 flex items-center gap-2 min-w-0">
              <Wand2 size={16} className="flex-shrink-0" /> Message translation as per Timeless - the editor for anything the questions above do not cover
            </div>
            <div className="flex flex-wrap items-center gap-2">
              {editorOpen && (
                <button data-testid="add-line-open" onClick={() => (addLineOpen && addLineAnchor === "header" ? setAddLineOpen(false) : openAddLine())}
                  className="text-xs px-2.5 py-1.5 border border-amber-300 bg-amber-50 text-amber-900 rounded-md flex items-center gap-1 font-medium flex-shrink-0 hover:bg-amber-100"><Plus size={12} /> Add line</button>
              )}
              <button type="button" data-testid="translation-toggle" aria-expanded={editorOpen} onClick={() => setEditorOpen(o => !o)}
                className="text-xs px-2.5 py-1.5 border border-[#005399] text-[#005399] bg-white rounded-md flex items-center gap-1 font-medium flex-shrink-0 hover:bg-[#EEF2F8]">
                <ChevronDown size={12} className={editorOpen ? "rotate-180" : ""} /> {editorOpen ? "Hide the editor" : "Click to expand"}
              </button>
            </div>
          </div>
          {!editorOpen && (
            <div data-testid="translation-summary" className="text-xs text-stone-500">
              Folded away. Open it to map other fields, add a line or correct a value by hand
              {decisionFields.length + valueFixRows.length + missingRows.length > 0
                ? ` - ${[decisionFields.length ? `${decisionFields.length} field(s) to decide` : "", valueFixRows.length ? `${valueFixRows.length} value(s) to correct` : "", missingRows.length ? `${missingRows.length} requirement(s) with no line` : ""].filter(Boolean).join(", ")}.`
                : "."}
            </div>
          )}
          {editorOpen && (<>
          {addLineOpen && addLineAnchor === "header" && addLineForm()}

          {decisionFields.length > 0 ? (
            <div data-testid="unmapped-intro" className="text-xs text-stone-500">
              {decisionFields.length} field(s) the client sends might be a Timeless requirement written differently - by name (an OBX/NTE identifier) or by position (e.g. a different field number within the same segment) - because a field of the same kind is still open. If one of these is just the Timeless requirement written differently, map it below - this is applied as an alias, so the report can recognize it correctly. Type in a box to narrow its list (e.g. "fort").{idPanelActive ? " OBX / NTE labels are mapped in the list below." : ""}
            </div>
          ) : (
            <div data-testid="unmapped-intro" className="text-xs text-stone-500">Nothing here needs a decision: every field the client sent either matches a loaded requirement or isn't one the requirements ask for. Use <strong>Add line</strong> for anything the client needs to send, or correct a value below.</div>
          )}

          {(decisionFields.length > 0 || hiddenNA.length > 0) && (
            <div data-testid="hide-bar" className="flex flex-wrap items-center gap-1.5 text-xs bg-stone-50 border border-stone-200 rounded-md px-2 py-1.5">
              {decisionFields.length > 0 && (
                <>
                  <span className="text-stone-500">Not needed by Timeless?</span>
                  {suggestedToHide.length > 0 && suggestedToHide.length < decisionRows.length && (
                    <button type="button" data-testid="hide-suggested" onClick={() => hideRows(suggestedToHide)}
                      title="The fields the tool can't tie to any requirement (nothing similar is suggested for them)"
                      className="px-2 py-1 rounded-md border border-[#005399] text-[#005399] bg-white hover:bg-[#EEF2F8] font-medium">Hide suggested ({suggestedToHide.length})</button>
                  )}
                  <button type="button" data-testid="hide-all" onClick={() => hideRows(decisionRows)}
                    title="Mark every field in this list as not applicable - it stays as sent and is not part of the score"
                    className="px-2 py-1 rounded-md border border-[#005399] text-[#005399] bg-white hover:bg-[#EEF2F8] font-medium">{suggestedToHide.length === decisionRows.length ? `Hide all ${decisionRows.length} - none look like a Timeless field` : `Hide all ${decisionRows.length}`}</button>
                  {decisionBySegment.length > 1 && (
                    <>
                      <span className="text-stone-400 ml-1">or by segment:</span>
                      {decisionBySegment.map(([seg, n]) => (
                        <button key={seg} type="button" data-testid="hide-segment" data-segment={seg}
                          onClick={() => hideRows(decisionRows.filter(f => (segmentTypeOf(f.entry.segment) || "other") === seg))}
                          className="px-2 py-1 rounded-full border border-stone-300 text-stone-600 bg-white hover:bg-stone-100 hl7-mono">{seg} <span className="font-semibold">{n}</span></button>
                      ))}
                    </>
                  )}
                </>
              )}
              {hiddenNA.length > 0 && (
                <span data-testid="hidden-line" className={`text-stone-500 ${decisionFields.length > 0 ? "ml-auto" : ""}`}>
                  {hiddenNA.length} hidden as not applicable - <button type="button" data-testid="show-hidden" onClick={restoreNotApplicable} className="underline text-[#005399]">show again</button>
                </span>
              )}
            </div>
          )}

          {decisionFields.length > 0 && (
            <div data-testid="unmapped-list" className={`space-y-2 ${decisionFields.length > 5 ? "max-h-[320px] overflow-y-auto pr-1" : ""}`}>
              {decisionRows.map(renderUnmappedRow)}
            </div>
          )}

          {idPanelActive && (
            <LabelRows fields={clientIdentifierFields} optionsFor={identifierOptionsFor} selectionFor={identifierSelectionFor} clientSelectionFor={clientSelectionFor}
              differs={translationDiffersFromClient} identifierMap={identifierMap} groupMap={groupMap} numMap={numMap} onNum={setFieldNumber} onPick={setFieldIdentifier} onGroup={setFieldGroup} onUseClient={restoreClientAnswer} />
          )}

          {disregardedFields.length > 0 && (
            <details data-testid="disregarded-fields" open={disregardedOpen} onToggle={e => setDisregardedOpen(e.currentTarget.open)} className="border border-stone-200 rounded-md bg-stone-50">
              <summary className="cursor-pointer px-3 py-2 text-xs text-stone-600">
                <strong>{disregardedFields.length} other field(s) disregarded</strong> - the requirements don't list them as required, conditional or optional, so they are not part of the score ({disregardedBySegment}). <span className="underline">{disregardedOpen ? "Hide them" : "Show them"}</span>
              </summary>
              <div className="px-3 pb-3 space-y-2">
                <div className="text-[11px] text-stone-500">Nothing is needed for these. Only map one if it really is a Timeless field written at another position.</div>
                {disregardedOpen && (
                  <div data-testid="disregarded-list" className={`space-y-2 ${disregardedFields.length > 8 ? "max-h-[440px] overflow-y-auto pr-1" : ""}`}>
                    {sortedFields(disregardedFields).map(renderUnmappedRow)}
                  </div>
                )}
              </div>
            </details>
          )}

          {groupableFields.length > 0 && (
            <details data-testid="group-section" open className="border border-stone-200 rounded-md bg-stone-50">
              <summary className="cursor-pointer px-3 py-2 text-xs font-semibold text-stone-700">Priority / grouping on lines the requirements already recognise ({groupableFields.length})</summary>
              <div className="px-3 pb-3 space-y-1.5">
                <div className="text-[11px] text-stone-500">Only needed when a message carries several feed bases or orders. P, S, T (Primary, Secondary, Tertiary) or a group number links a line to one order; with no group the line applies to every order. This sets the Grouping ID (OBX-4.1 / NTE-3.2).</div>
                {groupableFields.map(c => {
                  const info = fieldInfoFor(c);
                  return (
                    <div key={c.segment} data-testid="group-row" className="flex flex-wrap items-center gap-2 text-sm bg-white border border-stone-200 rounded-md p-2">
                      <div className="flex-1 min-w-[200px]">
                        <span className="hl7-mono text-xs text-stone-700">{identifierNameOf(c.segment)}</span>
                        <span className="text-stone-400 text-xs"> = "{c.value}"</span>
                        {info.description && <div className="text-[11px] text-stone-500 truncate">{info.description}</div>}
                      </div>
                      <GroupSelect value={info.groupEdit} current={info.group} onChange={v => setGroup(c.segment, v)} testId="group-select-recognised" />
                    </div>
                  );
                })}
              </div>
            </details>
          )}

          {routeRows.length > 0 && (
            <div data-testid="route-section" className="space-y-1.5">
              <div className="text-xs font-semibold text-stone-700">Feed route in this message</div>
              {routeRows.map(r => (
                <div key={r.vendorId} data-testid="route-row" className="flex flex-wrap items-center gap-2 text-sm bg-stone-50 border border-stone-200 rounded-md p-2">
                  <div className="flex-1 min-w-[220px]">
                    <span className="hl7-mono text-xs text-stone-700">{r.clientSegment}</span>
                    <span className="text-stone-500 text-xs"> sends "{r.clientValue}"</span>
                    <div className="text-[11px] text-stone-400">The document doesn't list route values - pick the one Timeless should receive{r.viaEdit === "corrected" || r.viaEdit === "added" ? " (changed - see below)" : ""}.</div>
                  </div>
                  <ChevronRight size={14} className="text-stone-400 flex-shrink-0" />
                  <RouteSelect testId="route-select-sent" onPick={val => addLine(r.vendorId, val)} />
                </div>
              ))}
            </div>
          )}

          <ValueFixList rows={valueFixRows} onCorrect={correctValue} />
          <MissingList rows={missingRows} nameOf={nameOf} openFor={rowFormFor} renderForm={addLineForm}
            onAdd={id => (rowFormFor === id ? setAddLineOpen(false) : openAddLine(id))} />
          </>)}
        </div>
      )}
      </ErrorBoundary>

      <ErrorBoundary label="Your changes">
        {translationReady && edits.length > 0 && (
          <div data-testid="your-changes" className="bg-white border border-stone-300 rounded-lg p-4">
            <AppliedEdits edits={edits} onUndo={removeEdit} />
          </div>
        )}
      </ErrorBoundary>

      <ErrorBoundary label="Translated message">
      {(translationReady || idPanelActive) && (!idPanelActive || translateShown) && (
        <div data-testid="translated-message" className="bg-white border border-blue-200 rounded-lg p-4 space-y-2">
          <div className="text-sm font-semibold text-blue-800 flex items-center gap-2">
            <RefreshCw size={16} /> Translated message - {transformedMessage.changedLineNumbers.length === 0 && !transformedMessage.leftOutCount ? "no changes yet" : [transformedMessage.changedLineNumbers.length ? `${transformedMessage.changedLineNumbers.length} line(s) changed` : "", transformedMessage.leftOutCount ? `${transformedMessage.leftOutCount} line(s) left out` : ""].filter(Boolean).join(", ")}
            {translatedReport && <span data-testid="translated-message-score" className="text-[11px] font-medium bg-blue-50 border border-blue-200 text-blue-900 rounded px-1.5 py-0.5">Compatibility after translation: {translatedReport.readinessPct}%</span>}
          </div>
          <div className="text-xs text-stone-500">This is what the message looks like after applying every confirmed translation above, plus any lines you added or values you corrected - the same idea as the transformation examples in the Timeless requirements. Anything with no confirmed change is left exactly as sent.{idPanelActive ? " OBX: the identifier replaces OBX-3.1. NTE: written as IDENTIFIER^grouping^value(^related value)." : ""}</div>
          {(transformedMessage.defaultedCalories || []).length > 0 && (
            <div data-testid="milk-default-note" className="text-xs text-blue-800 bg-blue-50 border border-blue-200 rounded-md p-2">No calories sent - defaulted to 20 kcal/oz (EHM/DHM default): {transformedMessage.defaultedCalories.join("; ")}</div>
          )}
          {(transformedMessage.trimmedFrequencies || []).length > 0 && (
            <div data-testid="frequency-trimmed-note" className="text-xs text-amber-800 bg-amber-50 border border-amber-200 rounded-md p-2">Feed frequency (RXE-1.2): the times after "and" were taken out - {transformedMessage.trimmedFrequencies.map((f, i) => <span key={i} className="hl7-mono">{i ? "; " : ""}{f.from} {"\u2192"} {f.to}</span>)}</div>
          )}
          {(transformedMessage.droppedLines || []).length > 0 && (
            <div data-testid="left-out-note" className="text-xs text-amber-800 bg-amber-50 border border-amber-200 rounded-md p-2">Left out of the transformed message (you chose to omit): {transformedMessage.droppedLines.map((l, i) => <span key={i} className="hl7-mono block">{l}</span>)}</div>
          )}
          <div className="flex flex-wrap gap-2 text-[10px] uppercase tracking-wide">
            <span className="px-1.5 py-0.5 rounded bg-sky-100 text-sky-900 border border-sky-300">renamed</span>
            <span className="px-1.5 py-0.5 rounded bg-emerald-100 text-emerald-900 border border-emerald-300">added</span>
            <span className="px-1.5 py-0.5 rounded bg-amber-100 text-amber-900 border border-amber-300">corrected</span>
          </div>
          <pre data-testid="translated-message-lines" className="text-xs hl7-mono bg-white text-stone-900 border border-stone-300 rounded-md p-3 overflow-x-auto whitespace-pre-wrap">
            {transformedMessage.text.split("\n").map((line, i) => {
              const kind = transformedMessage.lineKinds[i];
              const cls = kind === "added" ? "bg-emerald-100 -mx-3 px-3" : kind === "corrected" ? "bg-amber-100 -mx-3 px-3" : kind === "renamed" ? "bg-sky-100 -mx-3 px-3" : "";
              return <div key={i} className={cls}>{line}</div>;
            })}
          </pre>
          <TranslationForms forms={translationForms} active={calorieFormat} onUse={setCalorieFormat} />
          <div data-testid="priority-note" className="text-xs text-stone-700 bg-[#EEF2F8] border border-[#005399]/20 rounded-md p-2.5 space-y-1">
            <div className="font-semibold text-[#005399] flex items-center gap-1.5"><Info size={13} /> Note</div>
            {PRIORITY_NOTES.map((n, i) => <div key={i}>{n}</div>)}
          </div>
          <div className="flex flex-wrap items-center gap-2">
            <button type="button" data-testid="notes-toggle" aria-expanded={notesOpen} onClick={() => setNotesOpen(o => !o)}
              className="text-xs px-2.5 py-1 border border-amber-300 bg-amber-50 text-amber-900 rounded-md flex items-center gap-1.5 font-medium hover:bg-amber-100">
              <Star size={12} className="text-amber-500" fill="currentColor" /> Notes ({TRANSLATION_NOTES.length})
            </button>
            <span className="text-[11px] text-stone-400">The same notes are on the Notes sheet of the Excel download.</span>
          </div>
          {notesOpen && (
            <ul data-testid="notes-list" className="space-y-1.5 border border-amber-200 bg-amber-50/50 rounded-md p-3">
              {TRANSLATION_NOTES.map((n, i) => (
                <li key={i} data-testid="note-item" className="text-xs text-stone-700 flex items-start gap-2">
                  <Star size={11} className="mt-0.5 flex-shrink-0 text-amber-500" fill="currentColor" />
                  <span><span className="font-semibold text-stone-800">{n.topic}.</span> {n.note}</span>
                </li>
              ))}
            </ul>
          )}
        </div>
      )}
      </ErrorBoundary>

      <div className="flex items-center justify-between bg-white border border-stone-200 rounded-lg p-4">
        <div className="text-sm text-stone-500 flex items-center gap-2"><Info size={15} /> Confirm the required / conditional / optional grouping above reflects the actual requirements doc, then generate the report.</div>
        <div className="flex gap-2">
          <button onClick={() => setShowReport(false)} className="px-3 py-2 text-sm border border-stone-300 rounded-md text-stone-600 flex items-center gap-1"><RefreshCw size={14} /> Reset report</button>
          <button onClick={() => setShowReport(true)} className="px-4 py-2 text-sm bg-[#005399] text-white hover:bg-[#00417A] rounded-md flex items-center gap-1 font-medium">Generate compatibility report <ChevronRight size={14} /></button>
        </div>
      </div>

      <ErrorBoundary label="Compatibility report">
      {report && (
        <div className="bg-white border border-stone-200 rounded-lg p-5 space-y-5">
          <div className="flex flex-wrap items-center gap-2 border-b border-stone-100 pb-3">
            <ClipboardList size={18} className="text-stone-600" />
            <h2 className="text-lg font-semibold text-stone-800 flex-1 min-w-[220px]">Compatibility report &mdash; {ehr || "EHR"} &rarr; {vendor || "Timeless Medical"}{workflowLabel ? ` (${workflowLabel})` : ""}</h2>
            {asSentReport && translatedReport && (
              <div className="flex flex-wrap gap-2" data-testid="download-buttons">
                <button type="button" data-testid="download-docx" onClick={() => downloadReport("docx")}
                  className="px-3 py-1.5 text-xs rounded-md flex items-center gap-1 font-medium border border-[#005399] text-[#005399] bg-white hover:bg-[#EEF2F8]"><FileText size={14} /> Download Word (.docx)</button>
                <button type="button" data-testid="download-xlsx" onClick={() => downloadReport("xlsx")}
                  className="px-3 py-1.5 text-xs rounded-md flex items-center gap-1 font-medium border border-[#005399] text-[#005399] bg-white hover:bg-[#EEF2F8]"><FileSpreadsheet size={14} /> Download Excel (.xlsx)</button>
              </div>
            )}
          </div>
          {exportStatus && (
            <div data-testid="download-status" className={`text-xs rounded p-2 border ${exportStatus.state === "error" ? "bg-red-50 border-red-200 text-red-800" : exportStatus.state === "done" ? "bg-green-50 border-green-200 text-green-800" : "bg-blue-50 border-blue-200 text-blue-900"}`}>{exportStatus.text}</div>
          )}

          {asSentReport && translatedReport && (
            <div data-testid="stage-cards" className="space-y-2">
              <div className="text-xs text-stone-500">The message is checked twice: first exactly <strong>as sent</strong>, then <strong>after translation</strong> (renamed fields, lines you added, values you corrected). Click a card to see that check's table.</div>
              <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
                {[
                  { key: "asSent", title: "1. Message as sent", r: asSentReport, note: "no translation applied" },
                  { key: "translated", title: "2. After translation", r: translatedReport, note: `${translatedReport.translatedFields.length} renamed, ${edits.filter(e => e.kind === "add" || e.kind === "feedbase").length} added, ${edits.filter(e => e.kind === "replace").length} corrected` },
                ].map(({ key, title, r, note }) => (
                  <button key={key} data-testid={`stage-${key}`} onClick={() => setReportStage(key)}
                    className={`text-left rounded-md border p-3 flex items-center justify-between gap-3 ${reportStage === key ? "border-[#005399] bg-[#EAF2FC] ring-1 ring-[#005399]/30" : "border-stone-200 bg-white hover:bg-stone-50"}`}>
                    <div>
                      <div className="text-xs font-semibold uppercase tracking-wide text-stone-600">{title}</div>
                      <div className="text-[11px] text-stone-500">{r.requiredAligned} of {r.required.length} required aligned - {r.requiredMissing} missing, {r.requiredValueMismatch} value mismatch</div>
                      <div className="text-[11px] text-stone-500">All listed fields: {r.alignedAll} of {r.applicableCount} aligned ({r.coveragePct}%){key === "translated" && covDelta !== 0 && <span className={`ml-1 font-semibold ${covDelta > 0 ? "text-emerald-700" : "text-red-700"}`}>{deltaText(covDelta)}</span>} - {r.statusCounts["value-mismatch"] || 0} value mismatch, {r.statusCounts["conditional-missing"] || 0} conditional not sent</div>
                      {(key === "asSent" ? rulesA : rulesT) && <div data-testid={`card-rules-${key}`} className="text-[11px] text-stone-500">Interface rules: {rulesText(key === "asSent" ? rulesA : rulesT)}{key === "translated" && rulesMoved && <span className="ml-1 font-semibold text-emerald-700">(was {rulesText(rulesA)})</span>}</div>}
                      <div className="text-[11px] text-stone-400">{note}</div>
                    </div>
                    <div className="hl7-mono text-2xl font-semibold" style={{ color: key === "asSent" ? "#263B7E" : "#005399" }}>{r.readinessPct}%</div>
                  </button>
                ))}
              </div>
              <div data-testid="report-stage-note" className="text-xs text-stone-600">{stageNote}</div>
              <div className="text-[11px] text-stone-400">Readiness = required fields aligned &divide; required fields that apply. Client fields the requirements don't list are not counted.</div>
              <div className="text-xs text-stone-500">Showing the table for: <strong>{reportStage === "asSent" ? "the message as sent" : "the message after translation"}</strong></div>
            </div>
          )}

          {report.detectedWorkflow ? (
            <div className="flex items-start gap-2 bg-blue-50 border border-blue-200 rounded-md p-3 text-sm text-blue-800">
              <Info size={16} className="mt-0.5" />
              <div>
                Detected client message workflow: <strong>{report.detectedWorkflow}</strong>. All {report.totalLoaded} loaded Timeless requirements are shown below; {report.notApplicableCount} are tagged for a different workflow and marked "not applicable" rather than scored as missing.
              </div>
            </div>
          ) : (
            <div className="flex items-start gap-2 bg-amber-50 border border-amber-200 rounded-md p-3 text-sm text-amber-800">
              <AlertTriangle size={16} className="mt-0.5" />
              <div>Could not detect a message type from the client message (no MSH-9 found or unrecognized type) - all {report.totalLoaded} loaded Timeless requirements were compared regardless of workflow.</div>
            </div>
          )}

          {(report.translatedFields.length > 0 || report.disregardedSegmentTypes.length > 0) && (
            <div className="border border-stone-200 rounded-md p-3 space-y-2 bg-stone-50">
              <div className="text-xs font-semibold text-stone-600 uppercase tracking-wide">Translation &amp; scope summary</div>
              {report.translatedFields.length > 0 && (
                <div className="text-sm text-stone-700">
                  <div className="font-medium mb-1">{report.translatedFields.length} field(s) translated from EHR terminology to Timeless terminology:</div>
                  <ul className="space-y-0.5 pl-1">
                    {report.translatedFields.map((t, i) => (
                      <li key={i} className="text-xs hl7-mono text-stone-600">
                        "{t.rawSegment.replace(/^(OBX|NTE|OBXNTE)\|/, "")}" &rarr; <span className="text-blue-700">{t.vendorSegment}</span> ({t.vendorLabel})
                      </li>
                    ))}
                  </ul>
                </div>
              )}
              {report.disregardedSegmentTypes.length > 0 && (
                <div className="text-sm text-stone-700">
                  <div className="font-medium">{report.disregardedFieldCount} field(s) disregarded entirely - segments not referenced by any loaded Timeless requirement:</div>
                  <div className="text-xs text-stone-500 hl7-mono mt-0.5">{report.disregardedSegmentTypes.join(", ")}</div>
                </div>
              )}
            </div>
          )}

          <div className="grid grid-cols-2 md:grid-cols-5 gap-3">
            <ReadinessGauge pct={report.readinessPct} />
            {(() => {
              const pickTile = (level, statuses) => {
                const same = levelFilter === level && statuses.length === activeStatuses.size && statuses.every(x => activeStatuses.has(x));
                if (same) { setLevelFilter(null); setActiveStatuses(new Set()); return; }
                setLevelFilter(level); setActiveStatuses(new Set(statuses));
                setTimeout(() => { if (reportTableRef.current) reportTableRef.current.scrollIntoView({ behavior: "smooth", block: "start" }); }, 60);
              };
              const on = (level, statuses) => levelFilter === level && statuses.length === activeStatuses.size && statuses.every(x => activeStatuses.has(x));
              const tile = (testid, level, statuses, body) => (
                <button type="button" data-testid={testid} aria-pressed={on(level, statuses)} onClick={() => pickTile(level, statuses)} title="Click to list these fields below - click again to show everything"
                  className={`text-left bg-white border rounded-md p-3 hover:bg-stone-50 ${on(level, statuses) ? "border-[#005399] ring-1 ring-[#005399]" : "border-stone-200"}`}>{body}</button>
              );
              const condSent = report.conditional.filter(r => r.status === "aligned" || r.status === "aligned-optional").length;
              const condNotSent = report.conditional.filter(r => r.status === "conditional-missing").length;
              return (<>
                {tile("tile-required-aligned", "required", ["aligned"], <><div className="text-xs signal-teal font-medium">Required &mdash; aligned</div><div className="text-2xl font-semibold" style={{ color: "#005399" }}>{report.requiredAligned}</div><div className="text-xs text-stone-400">of {report.required.length} &middot; click to list</div></>)}
                {tile("tile-required-missing", "required", ["missing"], <><div className="text-xs signal-brick font-medium">Required &mdash; missing</div><div className="text-2xl font-semibold" style={{ color: "#A8433A" }}>{report.requiredMissing}</div><div className="text-xs text-stone-400">click to list</div></>)}
                {tile("tile-value-mismatch", "required", ["value-mismatch"], <><div className="text-xs signal-amber font-medium">Value mismatches</div><div className="text-2xl font-semibold" style={{ color: "#B8792A" }}>{report.requiredValueMismatch}</div><div className="text-xs text-stone-400">click to list</div></>)}
                {tile("tile-conditional", "conditional", [], <><div className="text-xs text-stone-500 font-medium">Conditional fields</div><div className="text-2xl font-semibold text-stone-700">{report.conditional.length}</div><div className="text-xs text-stone-400">{condSent} sent &middot; {condNotSent} not sent{condNotSent > 0 ? " (verify the condition)" : ""} &middot; not in the score</div></>)}
              </>);
            })()}
          </div>

          <div data-testid="score-why" className="text-xs text-stone-600 bg-stone-50 border border-stone-200 rounded-md p-2">
            <span className="font-medium text-stone-700">How the {report.readinessPct}% is worked out: </span>
            {report.ruleOpen > 0
              ? <>{report.requiredAligned} required fields aligned &divide; ({report.required.length} required fields + {report.ruleOpen} open interface-rule item{report.ruleOpen === 1 ? "" : "s"}) = {report.readinessPct}%. Still open:
                  <ul className="list-disc pl-5 mt-1 space-y-0.5">{report.ruleOpenItems.map((c, i) => <li key={i} data-testid="score-why-item">{c.status === "fail" ? "FAIL" : "WARN"} {c.text}</li>)}</ul></>
              : <>{report.requiredAligned} of {report.required.length} required fields aligned{report.required.length ? ` = ${report.readinessPct}%` : ""}; no interface-rule item is open. Conditional and optional fields are listed but are not part of this number.</>}
          </div>

          {(report.requiredMissing > 0 || report.requiredValueMismatch > 0) && (
            <div className="flex items-start gap-2 bg-red-50 border border-red-200 rounded-md p-3 text-sm text-red-800">
              <FileWarning size={16} className="mt-0.5" /><div>Resolve missing required fields and value mismatches below before go-live.</div>
            </div>
          )}

          <div className="flex flex-wrap items-center gap-2 pt-1">
            <span className="text-xs text-stone-500 mr-1">{activeStatuses.size === 0 && !levelFilter ? "Showing everything relevant to this message (not-applicable rows hidden - click that chip to see them):" : "Showing only:"}</span>
            {STATUS_ORDER.map(status => {
              const count = report.statusCounts[status] || 0;
              const active = activeStatuses.has(status);
              const style = STATUS_STYLE_MAP[status];
              return (
                <button key={status} onClick={() => toggleStatus(status)}
                  className={`text-xs px-2 py-1 rounded-full border flex items-center gap-1 ${active ? style.cls : "bg-white text-stone-400 border-stone-200"}`}>
                  {style.text} <span className="font-semibold">{count}</span>
                </button>
              );
            })}
            {levelFilter && <button type="button" data-testid="level-chip" onClick={() => setLevelFilter(null)} className="text-xs px-2 py-1 rounded-full border border-[#005399] bg-[#EEF2F8] text-[#005399]">{levelFilter === "required" ? "Required fields only" : "Conditional fields only"} &times;</button>}
            {(activeStatuses.size > 0 || levelFilter) && <button onClick={() => { setActiveStatuses(new Set()); setLevelFilter(null); }} className="text-xs px-2 py-1 rounded-full border border-stone-200 text-stone-500">Show all</button>}
            {report.extra.length > 0 && (
              <button type="button" data-testid="extras-chip" aria-expanded={extrasOpen} onClick={() => setExtrasOpen(o => !o)}
                title="Fields the EHR sends that the requirements don't ask for - informational only"
                className={`text-xs px-2 py-1 rounded-full border border-dashed flex items-center gap-1 ${extrasOpen ? "bg-sky-50 text-sky-900 border-sky-400" : "bg-white text-stone-500 border-stone-300 hover:bg-stone-50"}`}>
                <ChevronRight size={12} className={`transition-transform ${extrasOpen ? "rotate-90" : ""}`} />
                Extra fields sent by the EHR <span className="font-semibold">{report.extra.length}</span>
              </button>
            )}
          </div>

          {report.extra.length > 0 && extrasOpen && (
            <div data-testid="extras-panel" className="border border-stone-200 rounded-md p-3 bg-stone-50">
              <div className="text-sm font-semibold text-stone-700 mb-2">Extra fields sent by the EHR (not required by {vendorLabel}) <span className="font-normal text-xs text-stone-400">- informational only, not part of the score</span></div>
              <div className="overflow-auto max-h-[360px]"><table className="w-full text-sm border-collapse">
                <thead><tr className="text-left text-xs text-stone-500 uppercase tracking-wide border-b border-stone-200 sticky top-0 bg-stone-50"><th className="py-2 pr-3">Segment</th><th className="py-2 pr-3">Meaning</th><th className="py-2 pr-3">Value</th></tr></thead>
                <tbody>{report.extra.map((c, i) => (
                  <tr key={i} data-testid="extra-row" className="border-b border-stone-100">
                    <td className="py-2 pr-3 hl7-mono text-xs text-stone-600">{c.segment}</td>
                    <td className="py-2 pr-3 text-stone-600">
                      {c.isUnrecognizedIdentifier
                        ? <span className="text-[10px] uppercase tracking-wide px-1.5 py-0.5 rounded bg-stone-100 text-stone-500 border border-stone-200">informational note - not a recognized field</span>
                        : (c.meaning || "-")}
                    </td>
                    <td className="py-2 pr-3 text-stone-600">{c.value}</td>
                  </tr>
                ))}</tbody>
              </table></div>
            </div>
          )}

          <div ref={reportTableRef} data-testid="report-table" className="overflow-x-auto scroll-mt-4">
            <table className="w-full text-sm border-collapse">
              <thead><tr className="text-left text-xs text-stone-500 uppercase tracking-wide border-b border-stone-200">
                <th className="py-2 pr-3">Timeless segment</th><th className="py-2 pr-3">Field</th><th className="py-2 pr-3">Level</th><th className="py-2 pr-3">Workflow</th>
                <th className="py-2 pr-3">Accepted values</th><th className="py-2 pr-3">Client segment</th><th className="py-2 pr-3">Client value</th><th className="py-2 pr-3">Status</th>
              </tr></thead>
              <tbody>
                {(() => {
                  const byStatus = activeStatuses.size === 0 ? report.rows.filter(r => r.status !== "not-applicable") : report.rows.filter(r => activeStatuses.has(r.status));
                  const visibleRows = levelFilter ? byStatus.filter(r => r.level === levelFilter && r.applicable) : byStatus;
                  if (visibleRows.length === 0) return <tr><td colSpan={8} className="py-4 text-center text-sm text-stone-400 italic">No rows match the selected filters.</td></tr>;
                  return visibleRows.map((r, i) => (
                    <tr key={i} className={`border-b border-stone-100 align-top ${!r.applicable ? "opacity-50" : ""}`}>
                      <td className="py-2 pr-3 hl7-mono text-xs text-stone-700">{r.displaySegment || r.vendorSegment}</td>
                      <td className="py-2 pr-3 text-stone-600">{r.label || <span className="italic text-stone-400">(not named in the document)</span>}
                        {r.note && <div className="text-[11px] text-stone-400 max-w-[260px]">{r.note}</div>}
                        {r.alternates && <div className="text-[11px] text-stone-400">also called: <span className="hl7-mono">{r.alternates}</span></div>}
                      </td>
                      <td className="py-2 pr-3"><LevelBadge level={r.level} /></td>
                      <td className="py-2 pr-3 text-xs text-stone-500 uppercase">{r.workflow}</td>
                      <td className="py-2 pr-3 text-stone-500 text-xs">{r.acceptedValues || "-"}</td>
                      <td className="py-2 pr-3 hl7-mono text-xs text-stone-600">{r.clientSegment ? identifierClientDisplay(r.clientSegment, r.clientValue).segment : "-"}</td>
                      <td className="py-2 pr-3 text-stone-600">{r.clientValue ? identifierClientDisplay(r.clientSegment, r.clientValue).value : "-"}
                        {r.viaEdit === "added" && <span className="ml-1 text-[10px] uppercase px-1 py-0.5 rounded border bg-emerald-50 text-emerald-800 border-emerald-300">added</span>}
                        {r.viaEdit === "renamed" && <span className="ml-1 text-[10px] uppercase px-1 py-0.5 rounded border bg-blue-50 text-blue-800 border-blue-300" title={`was ${r.clientSegment}`}>renamed</span>}
                        {r.viaEdit === "corrected" && <span className="ml-1 text-[10px] uppercase px-1 py-0.5 rounded border bg-amber-50 text-amber-800 border-amber-300" title={`was ${r.originalValue}`}>corrected</span>}
                      </td>
                      <td className="py-2 pr-3"><StatusBadge status={r.status} reason={r.notApplicableReason} /></td>
                    </tr>
                  ));
                })()}
              </tbody>
            </table>
          </div>

          <div className="bg-stone-50 rounded-md p-4">
            <div className="text-sm font-semibold text-stone-700 mb-2">Summary for the team</div>
            <ul className="text-sm text-stone-600 space-y-1 list-disc pl-5">
              <li>{report.required.length} required fields; {report.requiredAligned} aligned, {report.requiredMissing} missing, {report.requiredValueMismatch} sent but with a value outside the accepted list.</li>
              {report.requiredMissing > 0 && <li>Missing: {report.rows.filter(r => r.status === "missing").map(r => `${r.label} (${r.displaySegment || r.vendorSegment})`).join(", ")}.</li>}
              {report.requiredValueMismatch > 0 && <li>Value mismatches: {report.rows.filter(r => r.status === "value-mismatch").map(r => `${r.label} sent "${r.clientValue}", expected one of: ${r.acceptedValues}`).join("; ")}.</li>}
              <li>{report.conditional.length} conditional fields depend on business logic this tool can't evaluate - confirm manually whether the condition applies.</li>
              <li>{report.extra.length} field(s) sent by the EHR aren't required by {vendorLabel} - informational only.</li>
            </ul>
          </div>
        </div>
      )}
      </ErrorBoundary>
      </>
      )}
      </div>
      <div className="text-center text-[11px] text-stone-400 pt-2">© 2026 TIMELESS MEDICAL SYSTEMS. All rights reserved.</div>
    </div>
  );
}
