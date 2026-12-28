import { useQuery, useQueryClient } from "@tanstack/react-query";
import { lazy, Suspense, useEffect } from "react";
import { Toaster } from "sonner";
import { Redirect, Route, Switch } from "wouter";
import { Busy, Trouble } from "./components/page";
import { api, type Me } from "./lib/api";
import * as queue from "./lib/queue";
import { Front, ComeIn } from "./screens/front";
import { Group } from "./screens/group";
import { Groups } from "./screens/groups";
import { Join } from "./screens/join";

const About = lazy(() => import("./screens/about"));
const All = lazy(() => import("./screens/all"));
const NewGroup = lazy(() => import("./screens/new-group"));
const Settings = lazy(() => import("./screens/settings"));

export function App() {
  const qc = useQueryClient();
  const me = useQuery({ queryKey: ["me"], queryFn: () => api<Me>("/me"), staleTime: 60_000 });
  const signedIn = me.data?.signed_in;

  useEffect(() => {
    if (!signedIn) return;
    queue.whenSent((group) => {
      void qc.invalidateQueries({ queryKey: ["group", group] });
      void qc.invalidateQueries({ queryKey: ["groups"] });
    });
    queue.start();
  }, [signedIn, qc]);

  if (me.isPending) return <Busy />;
  if (me.isError) return <Trouble error={me.error} retry={() => void me.refetch()} />;
  return (
    <>
      <Suspense fallback={<Busy />}>
        <Switch>
          <Route path="/join/:link">{(p) => <Join link={p.link} me={me.data} />}</Route>
          <Route path="/in/:token">{(p) => <ComeIn token={p.token} />}</Route>
          {!signedIn && <Route><Front /></Route>}
          <Route path="/">{() => <Groups />}</Route>
          <Route path="/new">{() => <NewGroup me={me.data} />}</Route>
          <Route path="/settings">{() => <Settings me={me.data} />}</Route>
          <Route path="/g/:id">{(p) => <Group key={p.id} id={p.id} me={me.data} />}</Route>
          <Route path="/g/:id/about">{(p) => <About id={p.id} />}</Route>
          <Route path="/g/:id/all">{(p) => <All id={p.id} />}</Route>
          <Route><Redirect to="/" replace /></Route>
        </Switch>
      </Suspense>
      <Toaster position="top-center" theme="system" toastOptions={{ className: "font-sans" }} />
    </>
  );
}
