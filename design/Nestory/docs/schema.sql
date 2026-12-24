-- Nestory A 设计验证稿。空库执行，连接逐次开启外键。
PRAGMA foreign_keys=ON;
CREATE TABLE projects(id TEXT PRIMARY KEY, owner_id TEXT NOT NULL, name TEXT NOT NULL, budget INTEGER CHECK(budget>=0), revision INTEGER NOT NULL DEFAULT 1 CHECK(revision>0)) STRICT;
CREATE TABLE spaces(p TEXT REFERENCES projects NOT NULL,id TEXT NOT NULL,name TEXT NOT NULL,PRIMARY KEY(p,id),UNIQUE(p,name)) STRICT;
CREATE TABLE categories(p TEXT REFERENCES projects NOT NULL,id TEXT NOT NULL,name TEXT NOT NULL,parent TEXT,PRIMARY KEY(p,id),FOREIGN KEY(p,parent) REFERENCES categories(p,id),CHECK(id<>parent)) STRICT;
CREATE UNIQUE INDEX cat_name ON categories(p,ifnull(parent,''),name);
CREATE TABLE expenses(p TEXT NOT NULL,id TEXT NOT NULL,name TEXT NOT NULL,category TEXT NOT NULL,space TEXT,initial INTEGER CHECK(initial>=0),plan INTEGER CHECK(plan>=0),estimate INTEGER CHECK(estimate>=0),confirmed INTEGER CHECK(confirmed>=0),archived INTEGER DEFAULT 0 NOT NULL CHECK(archived IN(0,1)),PRIMARY KEY(p,id),FOREIGN KEY(p,category) REFERENCES categories(p,id),FOREIGN KEY(p,space) REFERENCES spaces(p,id)) STRICT;
CREATE TABLE batches(p TEXT REFERENCES projects NOT NULL,id TEXT NOT NULL,total INTEGER NOT NULL CHECK(total>0),PRIMARY KEY(p,id)) STRICT;
CREATE TABLE entries(p TEXT NOT NULL,id TEXT NOT NULL,expense TEXT NOT NULL,batch TEXT NOT NULL,kind TEXT NOT NULL CHECK(kind IN('payment','refund','opening')),amount INTEGER NOT NULL CHECK(amount>0),state TEXT NOT NULL CHECK(state IN('pending','posted','void')),day TEXT,cutoff TEXT,detail_json TEXT NOT NULL DEFAULT '{}',PRIMARY KEY(p,id),UNIQUE(p,expense,id),FOREIGN KEY(p,expense) REFERENCES expenses(p,id),FOREIGN KEY(p,batch) REFERENCES batches(p,id),CHECK(state<>'posted' OR (kind='opening' AND cutoff IS NOT NULL) OR (kind<>'opening' AND day IS NOT NULL))) STRICT;
CREATE TABLE allocations(p TEXT NOT NULL,expense TEXT NOT NULL,refund TEXT NOT NULL,original TEXT NOT NULL,amount INTEGER NOT NULL CHECK(amount>0),PRIMARY KEY(p,refund,original),CHECK(refund<>original),FOREIGN KEY(p,expense,refund) REFERENCES entries(p,expense,id),FOREIGN KEY(p,expense,original) REFERENCES entries(p,expense,id)) STRICT;
CREATE TABLE receipts(actor TEXT NOT NULL,scope TEXT NOT NULL,request_key TEXT NOT NULL,payload_hash TEXT NOT NULL,response_json TEXT NOT NULL,PRIMARY KEY(actor,scope,request_key)) STRICT;
CREATE TABLE audit(p TEXT REFERENCES projects NOT NULL,seq INTEGER NOT NULL,actor TEXT NOT NULL,at_utc TEXT NOT NULL,action TEXT NOT NULL,object_id TEXT NOT NULL,before_json TEXT,after_json TEXT,reason TEXT,PRIMARY KEY(p,seq)) STRICT;
CREATE INDEX entry_list ON entries(p,state,day);
CREATE INDEX original_lookup ON allocations(p,original);
