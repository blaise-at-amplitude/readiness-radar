create table people (
  id serial primary key,
  email text not null unique,
  name text not null,
  title text not null default '',
  team text not null default '',
  manager_email text
);

create index people_manager_email_idx on people (manager_email);

create table trainings (
  id serial primary key,
  source text not null,
  external_id text not null,
  title text not null,
  kind text not null default 'course',
  unique (source, external_id)
);

create table assignments (
  id serial primary key,
  person_id integer not null references people (id) on delete cascade,
  training_id integer not null references trainings (id) on delete cascade,
  assigned_at timestamptz not null,
  due_at timestamptz,
  completed_at timestamptz,
  unique (person_id, training_id)
);

create index assignments_training_idx on assignments (training_id);
