import type {
  Analysis,
  ApiExplanation,
  ApiFormat,
  ApiSurface,
  Bridge,
  CodeExplanation,
  CodeSnippet,
  GraphDoc,
  Monitor,
  NewMonitor,
  Page,
  PetSnapshot,
  PetSpecies,
  PetTask,
  RepoRef,
  RepoWiki,
  Rewrite,
  RewriteMode,
  Settings,
  Synthesis
} from './types';

/**
 * The contract between the content script / side panel and the background worker.
 * Adding an entry here is enough to type both the caller and its handler.
 */
export interface Messages {
  'settings:get': { payload: void; result: Settings };
  'settings:set': { payload: { patch: Partial<Settings> }; result: Settings };

  'page:analyze': { payload: { page: Page; force?: boolean }; result: Analysis };
  'page:rewrite': { payload: { page: Page; mode: RewriteMode }; result: Rewrite };
  'selection:bridge': {
    payload: { selection: string; context: { title: string; url: string } };
    result: Bridge;
  };

  'code:explain': { payload: { snippet: CodeSnippet }; result: CodeExplanation };
  'repo:wiki': { payload: RepoRef; result: RepoWiki };

  'graph:add': { payload: { page: Page }; result: { docs: GraphDoc[] } };
  'graph:docs': { payload: void; result: GraphDoc[] };
  'graph:remove': { payload: { url: string }; result: GraphDoc[] };
  'graph:clear': { payload: void; result: void };
  'graph:synthesis': { payload: void; result: Synthesis | null };
  'graph:synthesize': { payload: void; result: Synthesis };
  'graph:collectOpenTabs': { payload: void; result: { added: number; docs: GraphDoc[] } };

  'monitors:list': { payload: void; result: Monitor[] };
  'monitors:add': { payload: NewMonitor; result: Monitor };
  'monitors:remove': { payload: { id: string }; result: Monitor[] };
  'monitors:check': { payload: { id: string }; result: Monitor };

  // `origin` is honoured only from the side panel; a content script always gets its own.
  'api:status': { payload: { origin?: string }; result: ApiSurface };
  'api:toggle': { payload: { origin?: string; on: boolean }; result: ApiSurface };
  'api:record': { payload: { samples: unknown }; result: void };
  'api:clear': { payload: { origin?: string }; result: ApiSurface };
  'api:export': {
    payload: { origin?: string; host: string; format: ApiFormat };
    result: { filename: string; content: string };
  };
  'api:explain': { payload: { origin?: string; host: string }; result: ApiExplanation };

  'pet:get': { payload: void; result: PetSnapshot };
  'pet:switch': { payload: { species: PetSpecies }; result: PetSnapshot };
  'pet:play': { payload: void; result: PetSnapshot };
  'pet:game': { payload: { score: number }; result: PetSnapshot };
  'pet:break': { payload: void; result: PetSnapshot };
  'pet:tidy': { payload: void; result: { closed: number; pet: PetSnapshot } };
  'pet:rename': { payload: { name: string }; result: PetSnapshot };
  'pet:tasks': { payload: void; result: PetTask[] };
  'pet:taskAdd': { payload: { text: string }; result: PetTask[] };
  'pet:taskToggle': { payload: { id: string }; result: { tasks: PetTask[]; pet: PetSnapshot } };
  'pet:taskRemove': { payload: { id: string }; result: PetTask[] };

  'ui:openPanel': { payload: void; result: void };
  'ui:openTab': { payload: { url: string }; result: void };
}

export type MessageType = keyof Messages;
export type Payload<T extends MessageType> = Messages[T]['payload'];
export type Result<T extends MessageType> = Messages[T]['result'];

/** Messages with a `void` payload are called with the type alone. */
export type Args<T extends MessageType> = Payload<T> extends void ? [] : [payload: Payload<T>];

export type Response<T> = { ok: true; data: T } | { ok: false; error: string };

export type MessageHandlers = {
  [T in MessageType]: (
    payload: Payload<T>,
    sender: chrome.runtime.MessageSender
  ) => Result<T> | Promise<Result<T>>;
};

/** Background worker -> content script. Fire and forget, no response. */
export type TabMessage =
  | { type: 'ui:toggleRail' }
  | { type: 'ui:bridge'; selection?: string }
  | { type: 'ui:monitor'; url?: string }
  | { type: 'ui:addToGraph' };
