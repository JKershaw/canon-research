# Harbour

A service that sends named jobs to workers for a workspace, watches over them while they run, and counts what they used.

- Whoever may send work sends a job with a name and an identifier of their own choosing. Sending the same identifier again never starts a second job; it answers with the one that was started.
- Whoever sent a job can see how it stands, from waiting to finished, failed or stopped, and read what it reported.
- A job can be asked to stop. Harbour says whether it has really stopped, and says it only when it has.
- For each job Harbour keeps an estimate of what it used, and says whether that is charged or counted against a subscription. An estimate is never called a charge.
- A job can only send jobs of its own if it was given that permission when it was sent. Without it, the job's own attempts are refused, and the refusal says why.
- Whoever sent a job can be woken when it ends, with how it ended.
- It works without Canon and without Harbour OS. Any program that can make requests over the web, with the workspace's permission, can send and watch jobs.
