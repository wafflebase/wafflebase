import type { FormSettings } from '@wafflebase/core/forms';
import type { TemplateSeed } from '../../types';

/**
 * Form templates. Each `definition` is a form document's whole Yorkie root
 * (docs/design/forms/forms.md), written verbatim by `seed:templates`.
 *
 * Ids are fixed, readable 8-character strings instead of the builder's random
 * ones: answers, response-sheet columns and branch targets are keyed by them,
 * so they must not move between seed runs. A copy made with "Use template"
 * keeps them, which is harmless — ids only need to be unique within a form.
 *
 * `timeZone` is deliberately absent: a template does not know where its
 * author is. "Use template" fills in the user's browser zone
 * (`CopyDestination.formTimeZone`); a copy made without one (the CLI, the
 * v1 API) reads as UTC, labeled as such, until the author sets a zone.
 */

/** Settings every template starts from: open, link-shared, no notification. */
function linkSettings(
  confirmationMessage: string,
  closedMessage: string,
): FormSettings {
  return {
    audience: 'link',
    oneResponsePerMember: false,
    accepting: true,
    confirmationMessage,
    closedMessage,
  };
}

const itEquipmentRequest: TemplateSeed = {
  slug: 'it-equipment-request',
  title: 'IT Equipment Request',
  description:
    'An intake form for laptops and monitors. The device you pick decides which detail page comes next, so IT gets exactly what it needs to order.',
  category: 'operations/requests',
  tags: ['form', 'it', 'request', 'intake'],
  content: {
    kind: 'form',
    definition: {
      title: 'IT equipment request',
      description:
        'Request a new laptop or monitor. IT reviews requests every weekday and will contact you if anything is unclear.',
      items: [
        {
          id: 'qname001',
          kind: 'question',
          type: 'short',
          title: 'Your name',
          required: true,
        },
        {
          id: 'qteam001',
          kind: 'question',
          type: 'short',
          title: 'Team',
          description: 'The team that owns the budget for this device.',
          required: true,
        },
        {
          id: 'qdevice1',
          kind: 'question',
          type: 'choice',
          title: 'What do you need?',
          required: true,
          options: [
            {
              id: 'olaptop1',
              label: 'Laptop',
              goTo: { kind: 'section', sectionId: 'slaptop1' },
            },
            {
              id: 'omonitr1',
              label: 'Monitor',
              goTo: { kind: 'section', sectionId: 'smonitr1' },
            },
          ],
          branching: true,
        },
        {
          id: 'qneedby1',
          kind: 'question',
          type: 'date',
          title: 'Needed by',
          description:
            'Allow at least five working days for anything that has to be ordered.',
          required: true,
        },
        {
          id: 'qnotes01',
          kind: 'question',
          type: 'paragraph',
          title: 'Notes',
          description:
            'Why you need it, or anything else IT should know, such as an accessibility need or a start date.',
          required: false,
        },
        {
          id: 'slaptop1',
          kind: 'section',
          title: 'Laptop details',
          next: { kind: 'submit' },
        },
        {
          id: 'qlapos01',
          kind: 'question',
          type: 'choice',
          title: 'Operating system',
          required: true,
          options: [
            { id: 'omacos01', label: 'macOS' },
            { id: 'owindow1', label: 'Windows' },
            { id: 'olinux01', label: 'Linux' },
          ],
        },
        {
          id: 'qlapuse1',
          kind: 'question',
          type: 'checkboxes',
          title: 'What will you mostly use it for?',
          description: 'Select all that apply.',
          required: false,
          options: [
            { id: 'ooffice1', label: 'Email, documents and meetings' },
            { id: 'ocode001', label: 'Software development' },
            { id: 'odesign1', label: 'Design, photo or video' },
            { id: 'odata001', label: 'Data analysis' },
          ],
        },
        {
          id: 'qlaprep1',
          kind: 'question',
          type: 'choice',
          title: 'Is this replacing a laptop you have now?',
          required: true,
          options: [
            { id: 'onewdev1', label: 'No, this is a new laptop' },
            { id: 'oreplac1', label: 'Yes, mine is broken or too slow' },
          ],
        },
        {
          id: 'smonitr1',
          kind: 'section',
          title: 'Monitor details',
          next: { kind: 'submit' },
        },
        {
          id: 'qmonsiz1',
          kind: 'question',
          type: 'choice',
          title: 'Screen size',
          required: true,
          options: [
            { id: 'o24inch1', label: '24-inch' },
            { id: 'o27inch1', label: '27-inch' },
            { id: 'o32inch1', label: '32-inch' },
            { id: 'owide341', label: '34-inch ultrawide' },
          ],
        },
        {
          id: 'qmoncnt1',
          kind: 'question',
          type: 'dropdown',
          title: 'How many?',
          required: true,
          options: [
            { id: 'ocount01', label: '1' },
            { id: 'ocount02', label: '2' },
          ],
        },
        {
          id: 'qmonlap1',
          kind: 'question',
          type: 'short',
          title: 'Which computer will it connect to?',
          description: 'For example, "MacBook Pro 14-inch" or "Dell desktop".',
          required: false,
        },
      ],
      theme: { preset: 'denim' },
      settings: linkSettings(
        'Thanks, your request is in. IT will confirm the order or follow up within two working days.',
        'Equipment requests are paused right now. Contact the IT team directly if it is urgent.',
      ),
    },
  },
};

const eventRegistration: TemplateSeed = {
  slug: 'event-registration',
  title: 'Event Registration',
  description:
    'A sign-up form for a meetup, workshop or party: who is coming, how, what they eat and whether they bring a guest. Online guests and anyone who cannot come skip the in-person page.',
  category: 'personal/travel-events',
  tags: ['form', 'event', 'registration', 'rsvp'],
  content: {
    kind: 'form',
    definition: {
      title: 'Event registration',
      description:
        "Save your spot. We'll send the agenda and directions to the email address you give below.",
      items: [
        {
          id: 'qname001',
          kind: 'question',
          type: 'short',
          title: 'Full name',
          required: true,
        },
        {
          id: 'qemail01',
          kind: 'question',
          type: 'short',
          title: 'Email',
          required: true,
          validation: { kind: 'email' },
        },
        {
          id: 'qattend1',
          kind: 'question',
          type: 'choice',
          title: 'Will you attend?',
          required: true,
          options: [
            { id: 'oinpers1', label: 'Yes, in person' },
            {
              id: 'oonline1',
              label: 'Yes, online',
              goTo: { kind: 'submit' },
            },
            {
              id: 'onotgo01',
              label: "Sorry, I can't make it",
              goTo: { kind: 'submit' },
            },
          ],
          branching: true,
        },
        {
          id: 'svisit01',
          kind: 'section',
          title: 'A few details',
          description: 'This helps us plan food and seating.',
        },
        {
          id: 'qdiet001',
          kind: 'question',
          type: 'checkboxes',
          title: 'Dietary needs',
          description: 'Select all that apply.',
          required: false,
          options: [
            { id: 'onodiet1', label: 'None' },
            { id: 'oveggie1', label: 'Vegetarian' },
            { id: 'ovegan01', label: 'Vegan' },
            { id: 'ogluten1', label: 'Gluten-free' },
            { id: 'ohalal01', label: 'Halal' },
            { id: 'onutall1', label: 'Nut allergy' },
          ],
        },
        {
          id: 'qplus001',
          kind: 'question',
          type: 'choice',
          title: 'Are you bringing a guest?',
          required: true,
          options: [
            { id: 'ojustme1', label: 'No, just me' },
            { id: 'oplusone', label: 'Yes, one guest' },
          ],
        },
      ],
      theme: { preset: 'berry' },
      settings: linkSettings(
        "Thanks for letting us know. If you're coming, look out for an email with the details a week before the event.",
        'Registration is closed. Thanks for your interest, and we hope to see you next time.',
      ),
    },
  },
};

/** One statement on a five-point agreement scale. */
const AGREE = {
  min: 1,
  max: 5,
  minLabel: 'Strongly disagree',
  maxLabel: 'Strongly agree',
};

const employeePulseSurvey: TemplateSeed = {
  slug: 'employee-pulse-survey',
  title: 'Employee Pulse Survey',
  description:
    'A short recurring check-in for your team: a rating, four scale questions and one open answer. Members only, one response each.',
  category: 'people/performance',
  tags: ['form', 'survey', 'pulse', 'engagement'],
  content: {
    kind: 'form',
    definition: {
      title: 'Employee pulse survey',
      description:
        'Two minutes, once a month. Answers are read by the people team and shared back only as team-level results.',
      items: [
        {
          id: 'qweek001',
          kind: 'question',
          type: 'rating',
          title: 'Overall, how have the last two weeks been?',
          required: true,
          rating: { max: 5 },
        },
        {
          id: 'qtools01',
          kind: 'question',
          type: 'scale',
          title: 'I have what I need to do my job well.',
          required: true,
          scale: { ...AGREE },
        },
        {
          id: 'qload001',
          kind: 'question',
          type: 'scale',
          title: 'My workload has been manageable.',
          required: true,
          scale: { ...AGREE },
        },
        {
          id: 'qclear01',
          kind: 'question',
          type: 'scale',
          title: 'I know what is expected of me this month.',
          required: true,
          scale: { ...AGREE },
        },
        {
          id: 'qenps001',
          kind: 'question',
          type: 'scale',
          title:
            'How likely are you to recommend this team as a place to work?',
          required: true,
          scale: {
            min: 0,
            max: 10,
            minLabel: 'Not at all likely',
            maxLabel: 'Extremely likely',
          },
        },
        {
          id: 'qeasier1',
          kind: 'question',
          type: 'paragraph',
          title: 'What is one thing that would make your work easier?',
          required: false,
        },
      ],
      theme: { preset: 'leaf' },
      settings: {
        audience: 'members',
        oneResponsePerMember: true,
        accepting: true,
        confirmationMessage:
          'Thank you. Results are shared with the team once everyone has had a chance to answer.',
        closedMessage:
          "This round of the survey has closed. We'll open the next one soon.",
      },
    },
  },
};

const customerFeedback: TemplateSeed = {
  slug: 'customer-feedback',
  title: 'Customer Feedback',
  description:
    'Ask customers how you did: a star rating, what went well, what to improve, and a contact page that only appears when they agree to hear back.',
  category: 'sales/customer-feedback',
  tags: ['form', 'feedback', 'customer', 'survey'],
  content: {
    kind: 'form',
    definition: {
      title: 'Customer feedback',
      description:
        'Tell us how we did. It takes about two minutes, and every response is read by our team.',
      items: [
        {
          id: 'qrate001',
          kind: 'question',
          type: 'rating',
          title: 'How would you rate your experience overall?',
          required: true,
          rating: { max: 5 },
        },
        {
          id: 'qwell001',
          kind: 'question',
          type: 'paragraph',
          title: 'What went well?',
          required: false,
        },
        {
          id: 'qbetter1',
          kind: 'question',
          type: 'paragraph',
          title: 'What could we do better?',
          required: false,
        },
        {
          id: 'qcontac1',
          kind: 'question',
          type: 'choice',
          title: 'May we contact you about your feedback?',
          required: true,
          options: [
            {
              id: 'ocontyes',
              label: 'Yes, you can contact me',
              goTo: { kind: 'section', sectionId: 'scontac1' },
            },
            {
              id: 'ocontno1',
              label: 'No, thanks',
              goTo: { kind: 'submit' },
            },
          ],
          branching: true,
        },
        {
          id: 'scontac1',
          kind: 'section',
          title: 'Your contact details',
          description: "We'll only use these to follow up on this feedback.",
          next: { kind: 'submit' },
        },
        {
          id: 'qcname01',
          kind: 'question',
          type: 'short',
          title: 'Name',
          required: true,
        },
        {
          id: 'qcemail1',
          kind: 'question',
          type: 'short',
          title: 'Email',
          required: true,
          validation: { kind: 'email' },
        },
        {
          id: 'qorder01',
          kind: 'question',
          type: 'short',
          title: 'Order or account number',
          description:
            'Optional, but it helps us find what you are referring to.',
          required: false,
        },
      ],
      theme: { preset: 'maple' },
      settings: linkSettings(
        'Thank you for your feedback. If you asked us to get in touch, we will reply within three working days.',
        'This feedback form is closed. Thank you for thinking of us.',
      ),
    },
  },
};

/** This file's templates, in gallery order — `../index.ts` concatenates them. */
export const seeds: TemplateSeed[] = [
  itEquipmentRequest,
  eventRegistration,
  employeePulseSurvey,
  customerFeedback,
];
